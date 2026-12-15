import {
  AccountHash,
  Args,
  CLTypeMap,
  CLValue,
  CLValueParser,
  Conversions,
  Hash,
  TypeID,
  URef,
} from 'casper-js-sdk';
import { IAccountInfo, ITxSignatureRequestArg } from '../../../../domain';
import { Maybe } from '../../../../typings';
import { getAccountInfoFromMap } from '../../common';
import { getBlockExplorerAccountUrl, getBlockExplorerHashUrl } from '../../../../utils';

export function getTxSignatureRequestArgs(
  args: Args,
  accountInfoMap: Record<string, IAccountInfo>,
  chainName: string,
): Record<string, ITxSignatureRequestArg> {
  return Object.fromEntries(
    [...args.args.entries()].map<[string, ITxSignatureRequestArg]>(entry =>
      parseArg(entry, accountInfoMap, chainName),
    ),
  );
}

function parseArg(
  [key, arg]: [string, CLValue],
  accountInfoMap: Record<string, IAccountInfo>,
  chainName: string,
): [string, ITxSignatureRequestArg] {
  const type = arg.type.getTypeID();

  switch (type) {
    case TypeID.Bool:
    case TypeID.String:
      return [key, parsePrefixedStringValue(arg.toString(), chainName, key)];
    case TypeID.Unit:
      return [key, { type: 'string', value: 'CLValue Unit' }];
    case TypeID.I32:
    case TypeID.I64:
    case TypeID.U8:
    case TypeID.U32:
    case TypeID.U64:
    case TypeID.U128:
    case TypeID.U256:
    case TypeID.U512: {
      const numStr = arg.toString();

      if (isUnixTimestamp(numStr, key)) {
        const isoDate = dateFromUnixTimestamp(numStr);

        return isoDate
          ? [key, { type: 'timestamp', value: isoDate }]
          : [key, { type: 'number', value: numStr }];
      }

      return [key, { type: 'number', value: numStr }];
    }

    case TypeID.URef: {
      return [key, parsePrefixedStringValue(arg.uref?.toPrefixedString() ?? '', chainName, key)];
    }

    case TypeID.Key: {
      const keyArg = arg.key;

      if (keyArg?.account) {
        const accountInfo =
          getAccountInfoFromMap(accountInfoMap, keyArg.account.toHex(), 'accountHash') ?? undefined;

        return [
          key,
          parsePrefixedStringValue(keyArg.account.toPrefixedString(), chainName, key, accountInfo),
        ];
      }

      if (keyArg?.uRef) {
        return [key, parsePrefixedStringValue(keyArg.uRef.toPrefixedString(), chainName, key)];
      }

      if (keyArg?.hash) {
        return [key, parsePrefixedStringValue(keyArg.hash.toHex(), chainName, key)];
      }

      return [key, { type: 'hash', value: keyArg?.toJSON() ?? '' }];
    }

    case TypeID.Option: {
      const option = arg.option;
      const optionValue = option?.value();

      if (!optionValue) {
        const optionCLType = option?.inner?.type.toString();

        return [key, { type: 'string', value: `None${optionCLType ? ` (${optionCLType})` : ''}` }];
      }

      return [
        key,
        {
          type: 'singleInner',
          value: [parseArg([key, optionValue], accountInfoMap, chainName)[1]],
        },
      ];
    }

    case TypeID.Result: {
      const result = arg.result;
      const resultValue = result?.value();

      if (!resultValue) {
        return [key, { type: 'string', value: '' }];
      }

      return [
        key,
        {
          type: result?.isSuccess ? 'resultOk' : 'resultErr',
          value: [parseArg([key, resultValue], accountInfoMap, chainName)[1]],
        },
      ];
    }

    case TypeID.List: {
      const listElements = arg.list?.elements;

      if (!listElements || arg.list?.isEmpty()) {
        return [key, { type: 'list', value: [] }];
      }

      const isUint8Array =
        arg.list?.elements.every(elem => elem.type.getTypeID() === TypeID.U8) ?? false;

      if (isUint8Array) {
        return [
          key,
          {
            type: 'hash',
            value: Conversions.encodeBase16(
              Uint8Array.from(arg.list?.toJSON().map(elem => Number(elem)) ?? []),
            ),
          },
        ];
      }

      return [
        key,
        {
          type: 'list',
          value: listElements
            .map(elem => parseArg(['', elem], accountInfoMap, chainName))
            .map(entry => entry[1]),
        },
      ];
    }

    case TypeID.Map: {
      const entries = arg.map?.getData() ?? [];
      const pairs = hidesMapEntries(arg) ? decodeMapEntries(arg) : null;

      if (pairs) {
        return [
          key,
          {
            type: 'list',
            value: pairs.map(pair => ({
              type: 'tuple',
              value: pair.map(inner => parseArg(['', inner], accountInfoMap, chainName)[1]),
            })),
          },
        ];
      }

      return [
        key,
        {
          type: 'map',
          value: Object.fromEntries(
            entries.map(entry =>
              parseArg([entry.inner1.toString(), entry.inner2], accountInfoMap, chainName),
            ),
          ),
        },
      ];
    }

    case TypeID.Tuple1: {
      const tupleOneElem = arg.tuple1?.value();

      if (!tupleOneElem) {
        return [key, { type: 'tuple', value: [] }];
      }

      return [
        key,
        {
          type: 'tuple',
          value: [parseArg(['', tupleOneElem], accountInfoMap, chainName)[1]],
        },
      ];
    }

    case TypeID.Tuple2: {
      const tuple2Inners = arg.tuple2?.value();

      if (!tuple2Inners?.length) {
        return [key, { type: 'tuple', value: [] }];
      }

      return [
        key,
        {
          type: 'tuple',
          value: tuple2Inners
            .map(elem => parseArg(['', elem], accountInfoMap, chainName))
            .map(entry => entry[1]),
        },
      ];
    }

    case TypeID.Tuple3: {
      const tuple3Inners = arg.tuple3?.value();

      if (!tuple3Inners?.length) {
        return [key, { type: 'tuple', value: [] }];
      }

      return [
        key,
        {
          type: 'tuple',
          value: tuple3Inners
            .map(elem => parseArg(['', elem], accountInfoMap, chainName))
            .map(entry => entry[1]),
        },
      ];
    }

    case TypeID.ByteArray:
      return [
        key,
        {
          type: 'hash',
          value: Conversions.encodeBase16(arg?.byteArray?.bytes?.() ?? new Uint8Array()),
        },
      ];

    case TypeID.Any:
      return [
        key,
        { type: 'hash', value: Conversions.encodeBase16(arg.any?.bytes() ?? new Uint8Array()) },
      ];

    case TypeID.PublicKey: {
      const publicKey = arg.publicKey?.toHex() ?? '';
      const accountInfo =
        getAccountInfoFromMap(accountInfoMap, publicKey, 'publicKey') ?? undefined;
      const link = getBlockExplorerAccountUrl(chainName, publicKey);

      return [
        key,
        { type: 'accountLink', value: publicKey, accountInfo, ...(link ? { link } : {}) },
      ];
    }

    default:
      return [key, { type: 'string', value: `Unknown type: ${type}` }];
  }
}

function parsePrefixedStringValue(
  val: string,
  chainName: string,
  key: string,
  accountInfo?: IAccountInfo,
): ITxSignatureRequestArg {
  try {
    if (val.startsWith('uref-')) {
      const uref = URef.fromString(val);
      const link = getBlockExplorerAccountUrl(chainName, uref.toPrefixedString());

      return { type: 'uref', value: uref.toPrefixedString(), ...(link ? { link } : {}) };
    } else if (val.startsWith('account-hash-')) {
      const account = AccountHash.fromString(val);
      const link = getBlockExplorerAccountUrl(chainName, account.toHex());

      return {
        type: 'accountLink',
        value: account.toHex(),
        ...(link ? { link } : {}),
        accountInfo,
      };
    } else if (isValidHashArg(val)) {
      const hash = Hash.fromHex(val.replace(/^(hash-)?/, ''));
      const link = getBlockExplorerHashUrl(chainName, hash.toHex());

      return { type: 'hash', value: hash.toHex(), ...(link ? { link } : {}) };
    } else if (isUnixTimestamp(val, key)) {
      const isoDate = dateFromUnixTimestamp(val);

      return isoDate ? { type: 'timestamp', value: isoDate } : { type: 'string', value: val };
    }

    return { type: 'string', value: val };
  } catch {
    return { type: 'string', value: val };
  }
}

function isValidHashArg(val: string): boolean {
  return /^(hash-)?[a-fA-F0-9]{64}$/.test(val);
}

function isUnixTimestamp(str: string, key: string): boolean {
  const possibleTimestampKeys = ['deadline', 'timestamp', 'time_to_live', 'expiration'];

  if (!possibleTimestampKeys.includes(key)) {
    return false;
  }

  if (!/^\d+$/.test(str)) {
    return false;
  }

  const num = Number(str);

  const maxDate = new Date('2060-12-31T23:59:59Z');
  const maxSeconds = Math.floor(maxDate.getTime() / 1000);
  const maxMillis = maxDate.getTime();

  if (str.length === 10) {
    return num >= 0 && num <= maxSeconds;
  }

  if (str.length === 13) {
    return num >= 0 && num <= maxMillis;
  }

  return false;
}

/** @return ISO string */
function dateFromUnixTimestamp(str: string): string | null {
  if (!/^\d+$/.test(str)) {
    return null;
  }

  if (str.length === 10) {
    return new Date(Number(str) * 1000).toISOString();
  } else if (str.length === 13) {
    return new Date(Number(str)).toISOString();
  }

  return null;
}

function readEncodedCount(map: CLValue): number {
  const bytes = map.bytes();

  return new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
}

/**
 * True for a map whose entries cannot all be shown keyed by display string: a key repeats in its
 * bytes or two keys print alike. Such a map is shown as a list of `[key, value]` tuples.
 */
export function hidesMapEntries(value: CLValue): boolean {
  if (value.type.getTypeID() !== TypeID.Map || !value.map) {
    return false;
  }

  const entries = value.map.getData();
  const shownKeys = new Set(entries.map(entry => entry.inner1.toString()));

  return readEncodedCount(value) !== entries.length || shownKeys.size !== entries.length;
}

function decodeMapEntries(map: CLValue): Maybe<[CLValue, CLValue][]> {
  if (!(map.type instanceof CLTypeMap)) {
    return null;
  }

  try {
    const count = readEncodedCount(map);
    const pairs: [CLValue, CLValue][] = [];
    let rest = map.bytes().subarray(4);

    for (let index = 0; index < count; index++) {
      const decodedKey = CLValueParser.fromBytesByType(rest, map.type.key);
      const decodedValue = CLValueParser.fromBytesByType(decodedKey.bytes, map.type.val);

      pairs.push([decodedKey.result, decodedValue.result]);
      rest = decodedValue.bytes;
    }

    return rest.length === 0 ? pairs : null;
  } catch {
    return null;
  }
}
