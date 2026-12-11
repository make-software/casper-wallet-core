import { Conversions } from 'casper-js-sdk';

import {
  concatBytes,
  delegatorPublicKeyBytes,
  delegatorPurseBytes,
  listBytes,
  reservationBytes,
} from '../../../../__test-utils__/nativeTx';
import { decodeDelegatorKinds, decodeReservations } from './auctionReservations';

const ED_DELEGATOR = '01' + 'd4'.repeat(32);
const SECP_DELEGATOR = '02' + '03' + 'e6'.repeat(32);
const VALIDATOR = '01' + 'a1'.repeat(32);
const PURSE = 'f7'.repeat(32);
const bytesOf = (hex: string) => Conversions.decodeBase16(hex);

const edReservation = (rate = 10) =>
  reservationBytes(delegatorPublicKeyBytes(bytesOf(ED_DELEGATOR)), bytesOf(VALIDATOR), rate);
const purseReservation = reservationBytes(delegatorPurseBytes(PURSE), bytesOf(VALIDATOR), 5);

describe('decodeReservations', () => {
  it('decodes public-key and purse delegators in order', () => {
    expect(decodeReservations(listBytes([edReservation(), purseReservation]))).toEqual([
      {
        delegator: { kind: 'publicKey', value: ED_DELEGATOR },
        validator: VALIDATOR,
        delegationRate: 10,
      },
      { delegator: { kind: 'purse', value: PURSE }, validator: VALIDATOR, delegationRate: 5 },
    ]);
  });

  it('decodes a secp256k1 delegator key', () => {
    const reservation = reservationBytes(
      delegatorPublicKeyBytes(bytesOf(SECP_DELEGATOR)),
      bytesOf(VALIDATOR),
      1,
    );

    expect(decodeReservations(listBytes([reservation]))?.[0].delegator.value).toBe(SECP_DELEGATOR);
  });

  it('decodes an empty list', () => {
    expect(decodeReservations(listBytes([]))).toEqual([]);
  });

  it('keeps duplicate reservations in order', () => {
    expect(decodeReservations(listBytes([edReservation(), edReservation()]))).toHaveLength(2);
  });

  it('rejects a trailing byte', () => {
    expect(
      decodeReservations(concatBytes(listBytes([edReservation()]), Uint8Array.of(0))),
    ).toBeNull();
  });

  it('rejects a list shorter than its count', () => {
    const truncated = concatBytes(Uint8Array.of(2, 0, 0, 0), edReservation());

    expect(decodeReservations(truncated)).toBeNull();
  });

  it('rejects an unknown delegator kind', () => {
    const reservation = reservationBytes(
      concatBytes(Uint8Array.of(2), bytesOf(ED_DELEGATOR)),
      bytesOf(VALIDATOR),
      1,
    );

    expect(decodeReservations(listBytes([reservation]))).toBeNull();
  });

  it('rejects a system public key as delegator', () => {
    const reservation = reservationBytes(
      delegatorPublicKeyBytes(Uint8Array.of(0)),
      bytesOf(VALIDATOR),
      1,
    );

    expect(decodeReservations(listBytes([reservation]))).toBeNull();
  });

  it('rejects an unknown validator key tag', () => {
    const reservation = reservationBytes(
      delegatorPublicKeyBytes(bytesOf(ED_DELEGATOR)),
      concatBytes(Uint8Array.of(3), bytesOf('a1'.repeat(32))),
      1,
    );

    expect(decodeReservations(listBytes([reservation]))).toBeNull();
  });

  it('rejects input shorter than the count', () => {
    expect(decodeReservations(Uint8Array.of(1, 0, 0))).toBeNull();
  });

  it('rejects a count larger than the items', () => {
    const huge = concatBytes(Uint8Array.of(0xff, 0xff, 0xff, 0xff), edReservation());

    expect(decodeReservations(huge)).toBeNull();
  });
});

describe('decodeDelegatorKinds', () => {
  it('decodes public-key and purse delegators in order', () => {
    const bytes = listBytes([
      delegatorPublicKeyBytes(bytesOf(ED_DELEGATOR)),
      delegatorPurseBytes(PURSE),
    ]);

    expect(decodeDelegatorKinds(bytes)).toEqual([
      { kind: 'publicKey', value: ED_DELEGATOR },
      { kind: 'purse', value: PURSE },
    ]);
  });

  it('rejects a trailing byte', () => {
    const bytes = concatBytes(listBytes([delegatorPurseBytes(PURSE)]), Uint8Array.of(0));

    expect(decodeDelegatorKinds(bytes)).toBeNull();
  });
});
