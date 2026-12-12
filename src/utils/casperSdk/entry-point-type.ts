import { LRUCache } from 'lru-cache';
import {
  type Contract,
  type ContractPackage,
  EntityAddr,
  EntityIdentifier,
  type EntryPointType,
  ErrProcessHttpRequest,
  HttpError,
  type QueryGlobalStateResult,
  type RpcClient,
  type Transaction,
} from 'casper-js-sdk';

/** A stored entry point's type and the package version it was read from. */
export interface IResolvedPackageEntryPoint {
  entryPointType: EntryPointType;
  contractVersion: number;
  protocolVersionMajor: number;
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

/**
 * Entry point type of the stored contract `tx` calls, read from the node's latest state, and the
 * package version it resolves to (`null` for a contract hash or name target): the pinned one, else
 * the highest enabled. `null` when `tx` calls no stored contract or the node's answer lacks a step;
 * `null` never means safe. Throws when the node gives no response or an HTTP error status.
 */
export async function resolveTxTargetEntryPoint(
  tx: Transaction,
  rpcClient: RpcClient,
  cache?: ContractEntryPointCache,
): Promise<{
  entryPointType: EntryPointType;
  packageVersion: {
    contractVersion: number;
    protocolVersionMajor: number;
    isLatest: boolean;
  } | null;
} | null> {
  const entryPointName = tx.entryPoint.customEntryPoint;

  if (!tx.target.stored?.id || !entryPointName) {
    return null;
  }

  try {
    const target = await readTarget(tx, rpcClient, cache);
    const entryPointType =
      target && (await readEntryPoints(target.source, rpcClient, cache))?.get(entryPointName);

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
    };
  } catch (e) {
    return nullUnlessUnreachable(e);
  }
}

/**
 * Entry point `entryPointName` of the highest enabled version of package `contractPackageHash`
 * (hex, no prefix); `null` when the node's answer lacks it. Throws like
 * {@link resolveTxTargetEntryPoint} when the node cannot be reached.
 */
export async function resolvePackageEntryPoint(
  contractPackageHash: string,
  entryPointName: string,
  rpcClient: RpcClient,
  cache?: ContractEntryPointCache,
): Promise<IResolvedPackageEntryPoint | null> {
  try {
    const contractPackage = await readPackage(contractPackageHash, rpcClient);
    const version = contractPackage && pickVersion(contractPackage, { protocolVersionMajor: null });
    const entryPointType =
      version && (await readEntryPoints(version, rpcClient, cache))?.get(entryPointName);

    return entryPointType
      ? {
          entryPointType,
          contractVersion: version.contractVersion,
          protocolVersionMajor: version.protocolVersionMajor,
        }
      : null;
  } catch (e) {
    return nullUnlessUnreachable(e);
  }
}

/** A JSON-RPC error carries its negative code in `statusCode`; an HTTP status is positive. */
function nullUnlessUnreachable(e: unknown): null {
  const unreachable = HttpError.isHttpError(e)
    ? e.statusCode > 0
    : e instanceof Error && e.message.startsWith(ErrProcessHttpRequest.message);

  if (unreachable) {
    throw e;
  }

  return null;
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
}

type EntryPointMap = ReadonlyMap<string, EntryPointType>;

type EntryPointSource = EntryPointMap | Pick<IPackageVersion, 'addrHex' | 'isEntity'>;

interface ITarget {
  source: EntryPointSource;
  picked: IPackageVersion | null;
  latest: IPackageVersion | null;
}

async function queryOrNull(
  rpcClient: RpcClient,
  key: string,
  path: string[] = [],
): Promise<QueryGlobalStateResult | null> {
  try {
    return await rpcClient.queryLatestGlobalState(key, path);
  } catch (e) {
    return nullUnlessUnreachable(e);
  }
}

const fromContractPackage = (contractPackage: ContractPackage): IPackage => ({
  versions: contractPackage.versions.map(v => ({
    contractVersion: v.contractVersion,
    protocolVersionMajor: v.protocolVersionMajor,
    addrHex: v.contractHash.hash.toHex(),
    isEntity: false,
  })),
  disabled: contractPackage.disabledVersions,
});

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
});

async function readPackage(hashHex: string, rpcClient: RpcClient): Promise<IPackage | null> {
  const legacy = (await queryOrNull(rpcClient, `hash-${hashHex}`))?.storedValue.contractPackage;

  if (legacy) {
    return fromContractPackage(legacy);
  }

  const json = (await queryOrNull(rpcClient, `package-${hashHex}`))?.rawJSON?.stored_value
    ?.SmartContract;

  return json ? fromSmartContractJson(json) : null;
}

const entryPointsOf = (contract: Contract): EntryPointMap =>
  new Map(contract.entryPoints.map(ep => [ep.name, ep.entryPoint.entryPointType]));

async function readEntryPoints(
  source: EntryPointSource,
  rpcClient: RpcClient,
  cache?: ContractEntryPointCache,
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
    const contract = (await queryOrNull(rpcClient, `hash-${addrHex}`))?.storedValue.contract;
    entryPoints = contract ? entryPointsOf(contract) : null;
  } else {
    const entity = await rpcClient
      .getLatestEntity(
        new EntityIdentifier(
          undefined,
          undefined,
          EntityAddr.fromPrefixedString(`entity-contract-${addrHex}`),
        ),
      )
      .catch(nullUnlessUnreachable);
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
): Promise<ITarget | null> {
  const id = tx.target.stored!.id;
  const account =
    tx.initiatorAddr.publicKey?.accountHash().toHex() ?? tx.initiatorAddr.accountHash?.toHex();
  const named = async (name: string) =>
    account ? (await queryOrNull(rpcClient, `account-hash-${account}`, [name]))?.storedValue : null;

  if (id.byHash) {
    const addrHex = id.byHash.toHex();
    const cached = cache?.get(addrHex);

    if (cached) {
      return { source: cached, picked: null, latest: null };
    }

    const contract = (await queryOrNull(rpcClient, `hash-${addrHex}`))?.storedValue.contract;

    if (!contract) {
      return { source: { addrHex, isEntity: true }, picked: null, latest: null };
    }

    const entryPoints = entryPointsOf(contract);
    cache?.set(addrHex, entryPoints);

    return { source: entryPoints, picked: null, latest: null };
  }

  if (id.byName) {
    const contract = (await named(id.byName))?.contract;

    return contract ? { source: entryPointsOf(contract), picked: null, latest: null } : null;
  }

  let contractPackage: IPackage | null = null;
  let pinned: { version?: number; protocolVersionMajor: number | null } | undefined;

  if (id.byPackageHash) {
    contractPackage = await readPackage(id.byPackageHash.addr.toHex(), rpcClient);
    pinned = id.byPackageHash;
  } else if (id.byPackageName) {
    const legacy = (await named(id.byPackageName.name))?.contractPackage;
    contractPackage = legacy ? fromContractPackage(legacy) : null;
    pinned = id.byPackageName;
  }

  const picked = contractPackage && pinned && pickVersion(contractPackage, pinned);

  return picked
    ? {
        source: picked,
        picked,
        latest: pickVersion(contractPackage!, { protocolVersionMajor: null }),
      }
    : null;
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
