import {
  type Contract,
  type ContractPackage,
  type ContractVersion,
  type EntryPointType,
  type RpcClient,
  type Transaction,
} from 'casper-js-sdk';

/**
 * Entry point type of the stored contract `tx` calls, read from the node's latest state. A package
 * target uses its pinned version, else its highest enabled one. `null` when `tx` calls no stored
 * contract or any step cannot be read; never throws, and `null` never means safe.
 */
export async function getTxTargetEntryPointType(
  tx: Transaction,
  rpcClient: RpcClient,
): Promise<EntryPointType | null> {
  const entryPointName = tx.entryPoint.customEntryPoint;

  if (!tx.target.stored?.id || !entryPointName) {
    return null;
  }

  try {
    const contract = await readTargetContract(tx, rpcClient);
    const entryPoint = contract?.entryPoints.find(ep => ep.name === entryPointName);

    return entryPoint?.entryPoint.entryPointType ?? null;
  } catch {
    return null;
  }
}

async function readTargetContract(tx: Transaction, rpcClient: RpcClient): Promise<Contract | null> {
  const id = tx.target.stored!.id;
  const read = async (key: string, path: string[] = []) =>
    (await rpcClient.queryLatestGlobalState(key, path)).storedValue;
  const readContract = async (hashHex: string) => (await read(`hash-${hashHex}`)).contract ?? null;
  const account =
    tx.initiatorAddr.publicKey?.accountHash().toHex() ?? tx.initiatorAddr.accountHash?.toHex();

  if (id.byHash) {
    return readContract(id.byHash.toHex());
  }

  if (id.byName) {
    return account ? ((await read(`account-hash-${account}`, [id.byName])).contract ?? null) : null;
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

  const version = contractPackage && pinned && pickVersion(contractPackage, pinned);

  return version ? readContract(version.contractHash.hash.toHex()) : null;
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
