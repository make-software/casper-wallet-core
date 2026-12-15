import { Args, CLValue, Conversions, Transaction, TypeID } from 'casper-js-sdk';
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

function decodeEmbeddedArgs(value: CLValue): Maybe<Args> {
  if (
    value.type.getTypeID() !== TypeID.List ||
    value.list?.type.elementsType.getTypeID() !== TypeID.U8
  ) {
    return null;
  }

  try {
    const bytes = value.list.bytes().slice(4);
    const parsed = Args.fromBytes(bytes);
    const reserialised = parsed.toBytes();

    return reserialised.length === bytes.length && reserialised.every((b, i) => b === bytes[i])
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function someNested(value: CLValue, test: (value: CLValue) => boolean): boolean {
  if (test(value)) {
    return true;
  }

  const some = (inner: CLValue) => someNested(inner, test);

  switch (value.type.getTypeID()) {
    case TypeID.Option:
      return value.option?.inner ? some(value.option.inner) : false;
    case TypeID.Result:
      return value.result ? some(value.result.inner) : false;
    case TypeID.List:
      return value.list?.elements.some(some) ?? false;
    case TypeID.Map:
      return value.map?.getData().some(entry => some(entry.inner1) || some(entry.inner2)) ?? false;
    case TypeID.Tuple1:
      return value.tuple1 ? some(value.tuple1.value()) : false;
    case TypeID.Tuple2:
      return value.tuple2?.value().some(some) ?? false;
    case TypeID.Tuple3:
      return value.tuple3?.value().some(some) ?? false;
    default:
      return false;
  }
}

function isPurseReference(value: CLValue): boolean {
  switch (value.type.getTypeID()) {
    case TypeID.URef:
      return true;
    case TypeID.Key:
      return Boolean(value.key?.uRef);
    default:
      return false;
  }
}

/** True when the card cannot show every encoded entry: a key repeats or two keys print alike. */
function isMapWithRepeatedKey(value: CLValue): boolean {
  if (value.type.getTypeID() !== TypeID.Map || !value.map) {
    return false;
  }

  const entries = value.map.getData();
  const bytes = value.bytes();
  const encodedCount = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
  const shownKeys = new Set(entries.map(entry => entry.inner1.toString()));

  return encodedCount !== entries.length || shownKeys.size !== entries.length;
}

/**
 * The proxy approval card, or null when the session must be shown as plain WASM: no target
 * package or entry point, a package-hash clash, a non-U512 `attached_value`, embedded args that
 * do not re-serialise to their exact bytes, or an embedded arg carrying a URef or a map with a
 * repeated key at any depth.
 */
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

  let embeddedArgs: Maybe<Args> = null;

  const argsToParse = new Map(wasmProxyArgs.args);

  if (args) {
    embeddedArgs = decodeEmbeddedArgs(args);

    if (
      !embeddedArgs ||
      [...embeddedArgs.args.values()].some(
        value => someNested(value, isPurseReference) || someNested(value, isMapWithRepeatedKey),
      )
    ) {
      return null;
    }
  }

  argsToParse.delete('args');
  argsToParse.delete('contract_package_hash');
  argsToParse.delete('entry_point');
  argsToParse.delete('package_hash');
  argsToParse.delete('attached_value');

  const contractPackageHash = contract_package_hash.toString();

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
