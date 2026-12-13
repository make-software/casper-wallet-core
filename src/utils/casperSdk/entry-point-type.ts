import { LRUCache } from 'lru-cache';
import {
  type Contract,
  EntityAddr,
  EntityIdentifier,
  EntryPointType,
  ErrProcessHttpRequest,
  HttpError,
  type QueryGlobalStateResult,
  type RpcClient,
  type Transaction,
} from 'casper-js-sdk';

import type { EntryPointAuthorityReason, ILogger } from '../../domain';

/** A stored entry point's type and the package version it was read from. */
export interface IResolvedPackageEntryPoint {
  entryPointType: EntryPointType;
  contractVersion: number;
  protocolVersionMajor: number;
  /**
   * Whether a call naming only this version number keeps resolving to this version: the package is
   * locked, or the current protocol major is known to equal its major and no other key shares the
   * number.
   */
  versionOnlyPinIsBound: boolean;
}

/**
 * `null` when entry point `type` runs without the caller's authority (`Called`, `Factory`,
 * `Contract`); otherwise why it may not. Anything not allow-listed, including a missing type, is
 * `unverifiedEntryPoint`.
 */
export function getEntryPointAuthorityReason(
  type: EntryPointType | null | undefined,
): EntryPointAuthorityReason | null {
  switch (type) {
    case EntryPointType.Called:
    case EntryPointType.Factory:
    case EntryPointType.Contract:
      return null;
    case EntryPointType.Caller:
    case EntryPointType.Session:
      return 'callerEntryPoint';
    default:
      return 'unverifiedEntryPoint';
  }
}

/**
 * Entry point types of contract versions by address. A version's entry points never change once
 * stored, so an entry never goes stale; the package is still read on every call.
 */
export type ContractEntryPointCache = LRUCache<string, ReadonlyMap<string, EntryPointType>>;

/** One {@link ContractEntryPointCache} per network, created on first use. */
export const createContractEntryPointCaches = () => {
  const caches = new Map<string, ContractEntryPointCache>();

  return (network: string): ContractEntryPointCache => {
    const cache = caches.get(network) ?? new LRUCache({ max: 500 });
    caches.set(network, cache);

    return cache;
  };
};

/** `decimals` values by contract version address. */
export type Cep18DecimalsCache = LRUCache<string, number>;

/** One {@link Cep18DecimalsCache} per network, created on first use. */
export const createCep18DecimalsCaches = () => {
  const caches = new Map<string, Cep18DecimalsCache>();

  return (network: string): Cep18DecimalsCache => {
    const cache = caches.get(network) ?? new LRUCache({ max: 500 });
    caches.set(network, cache);

    return cache;
  };
};

/**
 * Entry point type of the stored contract `tx` calls, read from the node's latest state, and the
 * package version it resolves to (`null` for a contract hash or name target): the pinned one, else
 * the highest enabled. `upgradable` is true when the contract the call runs can change without the
 * transaction changing. `null` when `tx` calls no stored contract or the node's answer lacks a
 * step; `null` never means safe. Throws when an RPC call fails without a JSON-RPC answer (no
 * response, an HTTP error status, a body lost or not JSON). Other exceptions, and JSON-RPC errors
 * other than an absent key, give `null` and go to `log`.
 */
export async function resolveTxTargetEntryPoint(
  tx: Transaction,
  rpcClient: RpcClient,
  cache?: ContractEntryPointCache,
  log?: ILogger,
): Promise<{
  entryPointType: EntryPointType;
  packageVersion: {
    contractVersion: number;
    protocolVersionMajor: number;
    isLatest: boolean;
  } | null;
  upgradable: boolean;
} | null> {
  const entryPointName = tx.entryPoint.customEntryPoint;

  if (!tx.target.stored?.id || !entryPointName) {
    return null;
  }

  try {
    const target = await readTarget(tx, rpcClient, cache, log);
    const entryPointType =
      target && (await readEntryPoints(target.source, rpcClient, cache, log))?.get(entryPointName);

    if (!target || !entryPointType) {
      return null;
    }

    const { picked, latest } = target;

    return {
      entryPointType,
      packageVersion: picked
        ? {
            contractVersion: picked.contractVersion,
            protocolVersionMajor: picked.protocolVersionMajor,
            isLatest:
              latest?.contractVersion === picked.contractVersion &&
              latest.protocolVersionMajor === picked.protocolVersionMajor,
          }
        : null,
      upgradable: await target.upgradable(),
    };
  } catch (e) {
    return nullUnlessUnreachable(e, log);
  }
}

/**
 * Entry point `entryPointName` of the highest enabled version of package `contractPackageHash`
 * (hex, no prefix); `null` when the node's answer lacks it. Throws like
 * {@link resolveTxTargetEntryPoint} when the node cannot be reached, and reports like it.
 */
export async function resolvePackageEntryPoint(
  contractPackageHash: string,
  entryPointName: string,
  rpcClient: RpcClient,
  cache?: ContractEntryPointCache,
  log?: ILogger,
): Promise<IResolvedPackageEntryPoint | null> {
  try {
    const contractPackage = await readPackage(contractPackageHash, rpcClient, log);
    const version = contractPackage && pickVersion(contractPackage, { protocolVersionMajor: null });
    const entryPointType =
      version && (await readEntryPoints(version, rpcClient, cache, log))?.get(entryPointName);

    return entryPointType
      ? {
          entryPointType,
          contractVersion: version.contractVersion,
          protocolVersionMajor: version.protocolVersionMajor,
          versionOnlyPinIsBound: await isVersionOnlyPinBound(
            contractPackage,
            version,
            rpcClient,
            log,
          ),
        }
      : null;
  } catch (e) {
    return nullUnlessUnreachable(e, log);
  }
}

/** JSON-RPC codes that mean the key or entity is absent, not that the node failed. */
const ABSENT_CODES = new Set([-32003, -32009, -32020]);

/** Errors an RPC call threw outside a JSON-RPC answer: the response was lost in transit. */
const transportErrors = new WeakSet<object>();

/** Runs one RPC call; an error it throws that is not an HTTP or JSON-RPC answer is transport. */
async function rpc<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (e) {
    if (e instanceof Error && !HttpError.isHttpError(e)) {
      transportErrors.add(e);
    }

    throw e;
  }
}

/** A JSON-RPC error carries its negative code in `statusCode`; an HTTP status is positive. */
function nullUnlessUnreachable(e: unknown, log?: ILogger, what = 'Entry point type'): null {
  if (HttpError.isHttpError(e)) {
    if (e.statusCode > 0) {
      throw e;
    }

    if (!ABSENT_CODES.has(e.statusCode)) {
      log?.reportError(e, `${what} could not be read: JSON-RPC error ${e.statusCode}`);
    }

    return null;
  }

  const unreachable =
    e instanceof SyntaxError ||
    (e instanceof Error &&
      (transportErrors.has(e) || e.message.startsWith(ErrProcessHttpRequest.message)));

  if (unreachable) {
    throw e;
  }

  log?.reportError(e, `${what} could not be read`);

  return null;
}

const majorOf = (version: string): number | null => {
  const major = Number.parseInt(version.split('.')[0], 10);

  return Number.isNaN(major) ? null : major;
};

/** `null` when the node's status is unavailable or announces an upgrade to a higher major. */
async function readCurrentMajor(rpcClient: RpcClient, log?: ILogger): Promise<number | null> {
  try {
    const status = await rpc(() => rpcClient.getStatus());
    const current = majorOf(status.protocolVersion);
    const next = status.nextUpgrade ? majorOf(status.nextUpgrade.protocolVersion) : current;

    return current === null || next === null || next > current ? null : current;
  } catch (e) {
    return nullUnlessUnreachable(e, log);
  }
}

const isLockedWithVersion = (contractPackage: IPackage) =>
  contractPackage.locked && contractPackage.versions.length > 0;

async function isVersionOnlyPinBound(
  contractPackage: IPackage,
  picked: IPackageVersion,
  rpcClient: RpcClient,
  log?: ILogger,
): Promise<boolean> {
  if (isLockedWithVersion(contractPackage)) {
    return true;
  }

  const collides =
    contractPackage.versions.some(
      v =>
        v.contractVersion === picked.contractVersion &&
        v.protocolVersionMajor !== picked.protocolVersionMajor,
    ) ||
    contractPackage.disabled.some(
      ([major, version]) =>
        version === picked.contractVersion && major !== picked.protocolVersionMajor,
    );

  return !collides && (await readCurrentMajor(rpcClient, log)) === picked.protocolVersionMajor;
}

/** One package version in either storage format; `isEntity` when it is an addressable entity. */
interface IPackageVersion {
  contractVersion: number;
  protocolVersionMajor: number;
  addrHex: string;
  isEntity: boolean;
}

interface IPackage {
  versions: IPackageVersion[];
  /** `[protocolVersionMajor, contractVersion]` pairs. */
  disabled: number[][];
  locked: boolean;
}

type EntryPointMap = ReadonlyMap<string, EntryPointType>;

type EntryPointSource = EntryPointMap | Pick<IPackageVersion, 'addrHex' | 'isEntity'>;

interface ITarget {
  source: EntryPointSource;
  picked: IPackageVersion | null;
  latest: IPackageVersion | null;
  upgradable: () => Promise<boolean>;
}

async function queryOrNull(
  rpcClient: RpcClient,
  key: string,
  path: string[] = [],
  log?: ILogger,
  what?: string,
): Promise<QueryGlobalStateResult | null> {
  try {
    return await rpc(() => rpcClient.queryLatestGlobalState(key, path));
  } catch (e) {
    return nullUnlessUnreachable(e, log, what);
  }
}

/**
 * `[major, version]` from either JSON form of a disabled version. casper-js-sdk 5.3.1 reverses the
 * object form, so the pairs are read from the raw JSON.
 */
const disabledPair = (v: any): number[] =>
  Array.isArray(v) ? v : [v.protocol_version_major, v.contract_version];

const fromContractPackage = (result: QueryGlobalStateResult | null): IPackage | null => {
  const contractPackage = result?.storedValue.contractPackage;

  if (!contractPackage) {
    return null;
  }

  const rawDisabled = result.rawJSON?.stored_value?.ContractPackage?.disabled_versions;

  return {
    versions: contractPackage.versions.map(v => ({
      contractVersion: v.contractVersion,
      protocolVersionMajor: v.protocolVersionMajor,
      addrHex: v.contractHash.hash.toHex(),
      isEntity: false,
    })),
    disabled: Array.isArray(rawDisabled)
      ? rawDisabled.map(disabledPair)
      : contractPackage.disabledVersions,
    locked: contractPackage.lockStatus === 'Locked',
  };
};

/** casper-js-sdk 5.3.1 does not parse a `SmartContract` stored value, so it is read from the JSON. */
const fromSmartContractJson = (json: any): IPackage => ({
  versions: json.versions.map((v: any) => ({
    contractVersion: v.entity_version_key.entity_version,
    protocolVersionMajor: v.entity_version_key.protocol_version_major,
    addrHex: String(v.entity_addr).replace('entity-contract-', ''),
    isEntity: true,
  })),
  disabled: json.disabled_versions.map((v: any): [number, number] => [
    v.protocol_version_major,
    v.entity_version,
  ]),
  locked: json.lock_status === 'Locked',
});

async function readPackage(
  hashHex: string,
  rpcClient: RpcClient,
  log?: ILogger,
  what?: string,
): Promise<IPackage | null> {
  const legacy = fromContractPackage(
    await queryOrNull(rpcClient, `hash-${hashHex}`, [], log, what),
  );

  if (legacy) {
    return legacy;
  }

  const json = (await queryOrNull(rpcClient, `package-${hashHex}`, [], log, what))?.rawJSON
    ?.stored_value?.SmartContract;

  return json ? fromSmartContractJson(json) : null;
}

const entryPointsOf = (contract: Contract): EntryPointMap =>
  new Map(contract.entryPoints.map(ep => [ep.name, ep.entryPoint.entryPointType]));

async function readEntryPoints(
  source: EntryPointSource,
  rpcClient: RpcClient,
  cache?: ContractEntryPointCache,
  log?: ILogger,
): Promise<EntryPointMap | null> {
  if (!('addrHex' in source)) {
    return source;
  }

  const { addrHex, isEntity } = source;
  const cached = cache?.get(addrHex);

  if (cached) {
    return cached;
  }

  let entryPoints: EntryPointMap | null = null;

  if (!isEntity) {
    const contract = (await queryOrNull(rpcClient, `hash-${addrHex}`, [], log))?.storedValue
      .contract;
    entryPoints = contract ? entryPointsOf(contract) : null;
  } else {
    const entity = await rpc(() =>
      rpcClient.getLatestEntity(
        new EntityIdentifier(
          undefined,
          undefined,
          EntityAddr.fromPrefixedString(`entity-contract-${addrHex}`),
        ),
      ),
    ).catch(e => nullUnlessUnreachable(e, log));
    const list = entity?.entity?.addressableEntity?.entryPoints;
    entryPoints = list
      ? new Map(
          list
            .filter(ep => ep.v1CasperVm)
            .map(ep => [ep.v1CasperVm!.name, ep.v1CasperVm!.entryPointType]),
        )
      : null;
  }

  if (entryPoints) {
    cache?.set(addrHex, entryPoints);
  }

  return entryPoints;
}

async function readTarget(
  tx: Transaction,
  rpcClient: RpcClient,
  cache?: ContractEntryPointCache,
  log?: ILogger,
): Promise<ITarget | null> {
  const id = tx.target.stored!.id;
  const account =
    tx.initiatorAddr.publicKey?.accountHash().toHex() ?? tx.initiatorAddr.accountHash?.toHex();
  const namedResult = async (name: string) =>
    account ? queryOrNull(rpcClient, `account-hash-${account}`, [name], log) : null;
  const named = async (name: string) => (await namedResult(name))?.storedValue;
  const notUpgradable = async () => false;

  if (id.byHash) {
    const addrHex = id.byHash.toHex();
    const cached = cache?.get(addrHex);

    if (cached) {
      return { source: cached, picked: null, latest: null, upgradable: notUpgradable };
    }

    const contract = (await queryOrNull(rpcClient, `hash-${addrHex}`, [], log))?.storedValue
      .contract;

    if (!contract) {
      return {
        source: { addrHex, isEntity: true },
        picked: null,
        latest: null,
        upgradable: notUpgradable,
      };
    }

    const entryPoints = entryPointsOf(contract);
    cache?.set(addrHex, entryPoints);

    return { source: entryPoints, picked: null, latest: null, upgradable: notUpgradable };
  }

  if (id.byName) {
    const contract = (await named(id.byName))?.contract;

    return contract
      ? { source: entryPointsOf(contract), picked: null, latest: null, upgradable: notUpgradable }
      : null;
  }

  let contractPackage: IPackage | null = null;
  let pinned: { version?: number; protocolVersionMajor: number | null } | undefined;

  if (id.byPackageHash) {
    contractPackage = await readPackage(id.byPackageHash.addr.toHex(), rpcClient, log);
    pinned = id.byPackageHash;
  } else if (id.byPackageName) {
    contractPackage = fromContractPackage(await namedResult(id.byPackageName.name));
    pinned = id.byPackageName;
  }

  const picked = contractPackage && pinned && pickVersion(contractPackage, pinned);

  if (!picked || !contractPackage || !pinned) {
    return null;
  }

  const upgradable = async () => {
    if (pinned.version != null) {
      return (
        pinned.protocolVersionMajor == null &&
        !(await isVersionOnlyPinBound(contractPackage, picked, rpcClient, log))
      );
    }

    return !isLockedWithVersion(contractPackage);
  };

  return {
    source: picked,
    picked,
    latest: pickVersion(contractPackage, { protocolVersionMajor: null }),
    upgradable,
  };
}

function pickVersion(
  contractPackage: IPackage,
  pinned: { version?: number; protocolVersionMajor: number | null },
): IPackageVersion | null {
  const isDisabled = (v: IPackageVersion) =>
    contractPackage.disabled.some(
      ([major, version]) => major === v.protocolVersionMajor && version === v.contractVersion,
    );

  return contractPackage.versions
    .filter(
      v =>
        !isDisabled(v) &&
        (pinned.protocolVersionMajor == null ||
          v.protocolVersionMajor === pinned.protocolVersionMajor) &&
        (pinned.version == null || v.contractVersion === pinned.version),
    )
    .reduce<IPackageVersion | null>(
      (best, v) =>
        !best ||
        v.protocolVersionMajor > best.protocolVersionMajor ||
        (v.protocolVersionMajor === best.protocolVersionMajor &&
          v.contractVersion > best.contractVersion)
          ? v
          : best,
      null,
    );
}

/**
 * The U8 in the `decimals` named key of package `contractPackageHash` (hex, no prefix) at
 * `version`, or at its highest enabled version when `version` is `null`. `null` when the node's
 * answer lacks a step or the value is not a U8. Throws like {@link resolveTxTargetEntryPoint}
 * when the node cannot be reached.
 */
export async function readCep18Decimals(
  contractPackageHash: string,
  version: { contractVersion: number; protocolVersionMajor: number } | null,
  rpcClient: RpcClient,
  cache?: Cep18DecimalsCache,
  log?: ILogger,
): Promise<number | null> {
  const what = `CEP-18 decimals of package ${contractPackageHash}`;

  try {
    const pkg = await readPackage(contractPackageHash, rpcClient, log, what);
    const picked =
      pkg &&
      pickVersion(
        pkg,
        version
          ? {
              version: version.contractVersion,
              protocolVersionMajor: version.protocolVersionMajor,
            }
          : { protocolVersionMajor: null },
      );

    if (!picked) {
      return null;
    }

    const cached = cache?.get(picked.addrHex);

    if (cached !== undefined) {
      return cached;
    }

    const namedKeys = picked.isEntity
      ? (
          await rpc(() =>
            rpcClient.getLatestEntity(
              new EntityIdentifier(
                undefined,
                undefined,
                EntityAddr.fromPrefixedString(`entity-contract-${picked.addrHex}`),
              ),
            ),
          ).catch(e => nullUnlessUnreachable(e, log, what))
        )?.entity?.addressableEntity?.namedKeys
      : (await queryOrNull(rpcClient, `hash-${picked.addrHex}`, [], log, what))?.storedValue
          .contract?.namedKeys;
    const key = namedKeys?.find(k => k.name === 'decimals')?.key;
    const u8 =
      key &&
      (await queryOrNull(rpcClient, key.toPrefixedString(), [], log, what))?.storedValue.clValue
        ?.ui8;
    const decimals = u8 ? Number(u8.getValue()) : null;

    if (decimals !== null) {
      cache?.set(picked.addrHex, decimals);
    }

    return decimals;
  } catch (e) {
    return nullUnlessUnreachable(e, log, what);
  }
}
