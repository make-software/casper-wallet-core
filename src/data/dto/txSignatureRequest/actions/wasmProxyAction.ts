import { Args, Conversions, Transaction, TypeID } from 'casper-js-sdk';
import {
  CSPR_COIN,
  IAccountInfo,
  IContractPackage,
  ITxSignatureRequestWasmProxyAction,
} from '../../../../domain';
import { Maybe } from '../../../../typings';
import {
  formatTokenBalance,
  getBlockExplorerContractPackageUrl,
  getDecimalTokenBalance,
} from '../../../../utils';
import { getTxSignatureRequestArgs } from './argumentsParser';
import { getWasmProxyContractPackageHash } from '../common';
import { getCsprFiatAmount } from '../../common';
import { blake2b } from '@noble/hashes/blake2';

export function getTxSignatureRequestWasmProxyAction(
  tx: Transaction,
  csprFiatRate: string,
  accountInfoMap: Record<string, IAccountInfo> = {},
  contractPackage: Maybe<IContractPackage>,
): Maybe<ITxSignatureRequestWasmProxyAction> {
  const wasmProxyArgs = tx.args;

  if (!wasmProxyArgs) {
    return null;
  }

  const contract_package_hash = getWasmProxyContractPackageHash(wasmProxyArgs);
  const entry_point = wasmProxyArgs.getByName('entry_point');
  const args = wasmProxyArgs.getByName('args');
  const attached = wasmProxyArgs.getByName('attached_value');

  if (!(contract_package_hash && entry_point)) {
    return null;
  }

  if (attached && attached.type.getTypeID() !== TypeID.U512) {
    return null;
  }

  const attachedValue = attached?.toString() ?? null;

  let embeddedArgs: Args | null = null;

  const argsToParse = new Map(wasmProxyArgs.args);

  if (args && args.type.getTypeID() === TypeID.List) {
    // TODO consider get rid of double conversion
    embeddedArgs = Args.fromBytes(
      Conversions.decodeBase16(
        Conversions.encodeBase16(args?.list?.bytes() ?? new Uint8Array()).substring(8),
      ),
    );
  }

  argsToParse.delete('args');
  argsToParse.delete('contract_package_hash');
  argsToParse.delete('entry_point');
  argsToParse.delete('package_hash');
  argsToParse.delete('attached_value');

  const contractPackageHash =
    contract_package_hash.toString() ?? contractPackage?.contractPackageHash ?? '';

  return {
    type: 'WASM_PROXY',
    entryPoint: entry_point.toString(),
    contractPackageHash,
    contractHash: null,
    iconUrl: contractPackage?.iconUrl ?? null,
    contractName: contractPackage?.name ?? '',
    contractLink: getBlockExplorerContractPackageUrl(
      tx.chainName,
      contractPackageHash || null,
      null,
    ),
    washHash: Conversions.encodeBase16(
      blake2b(tx.target.session?.moduleBytes ?? new Uint8Array(), { dkLen: 32 }),
    ),
    args: embeddedArgs?.args.size
      ? getTxSignatureRequestArgs(embeddedArgs, accountInfoMap, tx.chainName)
      : {},
    proxyArgs: getTxSignatureRequestArgs(
      Args.fromMap(Object.fromEntries(argsToParse.entries())),
      accountInfoMap,
      tx.chainName,
    ),
    attachedValue,
    attachedValueDecimal: attachedValue
      ? getDecimalTokenBalance(attachedValue, CSPR_COIN.decimals)
      : null,
    formattedAttachedValue: attachedValue
      ? formatTokenBalance(attachedValue, CSPR_COIN.decimals)
      : null,
    attachedValueFiat: attachedValue ? getCsprFiatAmount(attachedValue, csprFiatRate) : null,
  };
}
