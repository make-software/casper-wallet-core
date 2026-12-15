import { Conversions } from 'casper-js-sdk';

import { Maybe } from '../../../../typings';

export interface IDecodedDelegator {
  /** `publicKey`: `value` is a public key hex with its algorithm tag; `purse`: a 32-byte purse address hex. */
  readonly kind: 'publicKey' | 'purse';
  readonly value: string;
}

export interface IDecodedReservation {
  readonly delegator: IDecodedDelegator;
  /** Validator public key hex with its algorithm tag. */
  readonly validator: string;
  readonly delegationRate: number;
}

const PUBLIC_KEY_LENGTHS = new Map([
  [1, 32],
  [2, 33],
]);
const PURSE_ADDRESS_LENGTH = 32;

class ByteReader {
  private offset = 0;

  constructor(private readonly bytes: Uint8Array) {}

  get isDone(): boolean {
    return this.offset === this.bytes.length;
  }

  take(length: number): Maybe<Uint8Array> {
    if (this.offset + length > this.bytes.length) {
      return null;
    }

    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;

    return slice;
  }
}

function readU8(reader: ByteReader): Maybe<number> {
  return reader.take(1)?.[0] ?? null;
}

function readU32(reader: ByteReader): Maybe<number> {
  const bytes = reader.take(4);

  return bytes ? new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true) : null;
}

function readPublicKey(reader: ByteReader): Maybe<string> {
  const tag = readU8(reader);
  const length = tag === null ? undefined : PUBLIC_KEY_LENGTHS.get(tag);
  const key = length === undefined ? null : reader.take(length);

  return key && tag !== null ? Conversions.encodeBase16(Uint8Array.from([tag, ...key])) : null;
}

function readDelegator(reader: ByteReader): Maybe<IDecodedDelegator> {
  const kind = readU8(reader);

  if (kind === 0) {
    const value = readPublicKey(reader);

    return value ? { kind: 'publicKey', value } : null;
  }

  if (kind === 1) {
    const address = reader.take(PURSE_ADDRESS_LENGTH);

    return address ? { kind: 'purse', value: Conversions.encodeBase16(address) } : null;
  }

  return null;
}

function readReservation(reader: ByteReader): Maybe<IDecodedReservation> {
  const delegator = readDelegator(reader);
  const validator = delegator ? readPublicKey(reader) : null;
  const delegationRate = validator ? readU8(reader) : null;

  return delegator && validator && delegationRate !== null
    ? { delegator, validator, delegationRate }
    : null;
}

function readList<T>(bytes: Uint8Array, readItem: (reader: ByteReader) => Maybe<T>): Maybe<T[]> {
  try {
    const reader = new ByteReader(bytes);
    const count = readU32(reader);

    if (count === null) {
      return null;
    }

    const items: T[] = [];

    for (let index = 0; index < count; index++) {
      const item = readItem(reader);

      if (item === null) {
        return null;
      }

      items.push(item);
    }

    return reader.isDone ? items : null;
  } catch {
    return null;
  }
}

/** Decodes the bytes of an `add_reservations` `reservations` argument; null unless every byte forms the list. */
export function decodeReservations(bytes: Uint8Array): Maybe<IDecodedReservation[]> {
  return readList(bytes, readReservation);
}

/** Decodes the bytes of a `cancel_reservations` `delegators` argument; null unless every byte forms the list. */
export function decodeDelegatorKinds(bytes: Uint8Array): Maybe<IDecodedDelegator[]> {
  return readList(bytes, readDelegator);
}
