import {
  type Contract,
  type ContractPackage,
  type ContractVersion,
  type EntryPointType,
  ErrProcessHttpRequest,
  HttpError,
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
 * Entry point type of the stored contract `tx` calls, read from the node's latest state. A package
 * target uses its pinned version, else its highest enabled one. `null` when `tx` calls no stored
 * contract or the node's answer lacks a step; `null` never means safe. Throws when the node gives
 * no response or an HTTP error status.
 */
export async function getTxTargetEntryPointType(
  tx: Transaction,
  rpcClient: RpcClient,
): Promise<EntryPointType | null> {
  return (await resolveTxTargetEntryPoint(tx, rpcClient))?.entryPointType ?? null;
}

/**
 * {@link getTxTargetEntryPointType} with the package version the target resolves to;
 * `packageVersion` is `null` for a contract hash or name target.
 */
export async function resolveTxTargetEntryPoint(
  tx: Transaction,
  rpcClient: RpcClient,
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
    const target = await readTargetContract(tx, rpcClient);
    const entryPoint = target?.contract.entryPoints.find(ep => ep.name === entryPointName);

    if (!target || !entryPoint) {
      return null;
    }

    const { picked, latest } = target;

    return {
      entryPointType: entryPoint.entryPoint.entryPointType,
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
 * {@link getTxTargetEntryPointType} when the node cannot be reached.
 */
export async function resolvePackageEntryPoint(
  contractPackageHash: string,
  entryPointName: string,
  rpcClient: RpcClient,
): Promise<IResolvedPackageEntryPoint | null> {
  try {
    const contractPackage = (
      await rpcClient.queryLatestGlobalState(`hash-${contractPackageHash}`, [])
    ).storedValue.contractPackage;
    const version = contractPackage && pickVersion(contractPackage, { protocolVersionMajor: null });

    if (!version) {
      return null;
    }

    const contract = (
      await rpcClient.queryLatestGlobalState(`hash-${version.contractHash.hash.toHex()}`, [])
    ).storedValue.contract;
    const entryPoint = contract?.entryPoints.find(ep => ep.name === entryPointName);

    return entryPoint
      ? {
          entryPointType: entryPoint.entryPoint.entryPointType,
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

interface ITargetContract {
  contract: Contract;
  picked: ContractVersion | null;
  latest: ContractVersion | null;
}

async function readTargetContract(
  tx: Transaction,
  rpcClient: RpcClient,
): Promise<ITargetContract | null> {
  const id = tx.target.stored!.id;
  const read = async (key: string, path: string[] = []) =>
    (await rpcClient.queryLatestGlobalState(key, path)).storedValue;
  const readContract = async (hashHex: string) => (await read(`hash-${hashHex}`)).contract ?? null;
  const account =
    tx.initiatorAddr.publicKey?.accountHash().toHex() ?? tx.initiatorAddr.accountHash?.toHex();

  if (id.byHash || id.byName) {
    const contract = id.byHash
      ? await readContract(id.byHash.toHex())
      : account
        ? ((await read(`account-hash-${account}`, [id.byName!])).contract ?? null)
        : null;

    return contract && { contract, picked: null, latest: null };
  }

  let contractPackage: ContractPackage | undefined;
  let pinned: { version?: number; protocolVersionMajor: number | null } | undefined;

  if (id.byPackageHash) {
    contractPackage = (await read(`hash-${id.byPackageHash.addr.toHex()}`)).contractPackage;
    pinned = id.byPackageHash;
  } else if (id.byPackageName && account) {
    contractPackage = (await read(`account-hash-${account}`, [id.byPackageName.name]))
      .contractPackage;
    pinned = id.byPackageName;
  }

  const picked = contractPackage && pinned && pickVersion(contractPackage, pinned);

  if (!contractPackage || !picked) {
    return null;
  }

  const contract = await readContract(picked.contractHash.hash.toHex());

  return (
    contract && {
      contract,
      picked,
      latest: pickVersion(contractPackage, { protocolVersionMajor: null }),
    }
  );
}

function pickVersion(
  contractPackage: ContractPackage,
  pinned: { version?: number; protocolVersionMajor: number | null },
): ContractVersion | null {
  const isDisabled = (v: ContractVersion) =>
    contractPackage.disabledVersions.some(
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
    .reduce<ContractVersion | null>(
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
