import * as fc from 'fast-check';
import { KeyAlgorithm, PrivateKey, PublicKey } from 'casper-js-sdk';

import { getAccountHashFromPublicKey } from './accountHash';

/**
 * The whole point of `accountHash.ts` is to reproduce `casper-js-sdk` byte-for-byte without
 * linking it. `casper-js-sdk` is therefore imported *here* (tests are never bundled) and used
 * as the oracle: every assertion below compares against the SDK rather than against a constant
 * we wrote down ourselves.
 */
const sdkAccountHash = (publicKey: string) => PublicKey.fromHex(publicKey).accountHash().toHex();

/** Public keys the SDK accepts: derived from a random private key, so always a curve point. */
const validPublicKey = (algorithm: KeyAlgorithm) =>
  fc
    .uint8Array({ minLength: 32, maxLength: 32 })
    .map(seed => {
      try {
        return PrivateKey.fromHex(Buffer.from(seed).toString('hex'), algorithm).publicKey.toHex();
      } catch {
        return null;
      }
    })
    .filter((key): key is string => key !== null);

const ED25519_KEY = '0106956df3aba7115e28271d053205ec7f33cab259f8e2da2f38150f0ece65a2a8';
const SECP256K1_KEY = '0202e99759649fa63a72c685b72e696b30c90f1deabb02d0d9b1de45eb371a73e5bb';

describe('getAccountHashFromPublicKey', () => {
  describe('parity with casper-js-sdk', () => {
    it('matches the SDK for a known ED25519 key', () => {
      expect(getAccountHashFromPublicKey(ED25519_KEY)).toBe(sdkAccountHash(ED25519_KEY));
    });

    it('matches the SDK for a known SECP256K1 key', () => {
      expect(getAccountHashFromPublicKey(SECP256K1_KEY)).toBe(sdkAccountHash(SECP256K1_KEY));
    });

    it.each([
      ['ED25519', KeyAlgorithm.ED25519],
      ['SECP256K1', KeyAlgorithm.SECP256K1],
    ])('matches the SDK for arbitrary %s keys', async (_name, algorithm) => {
      await fc.assert(
        fc.property(validPublicKey(algorithm), publicKey => {
          expect(getAccountHashFromPublicKey(publicKey)).toBe(sdkAccountHash(publicKey));
        }),
      );
    });

    it('accepts upper-case hex, like the SDK, and hashes it identically', () => {
      const upperCased = `01${ED25519_KEY.slice(2).toUpperCase()}`;

      expect(getAccountHashFromPublicKey(upperCased)).toBe(sdkAccountHash(upperCased));
      expect(getAccountHashFromPublicKey(upperCased)).toBe(
        getAccountHashFromPublicKey(ED25519_KEY),
      );
    });

    it('returns lower-case hex with no "account-hash-" prefix', () => {
      expect(getAccountHashFromPublicKey(ED25519_KEY)).toMatch(/^[0-9a-f]{64}$/);
    });

    it('hashes a key that is not a curve point, which the SDK refuses', () => {
      const notOnCurve = `02${'00'.repeat(33)}`;

      expect(() => sdkAccountHash(notOnCurve)).toThrow();
      expect(getAccountHashFromPublicKey(notOnCurve)).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  describe('rejects what the SDK rejects', () => {
    it.each([
      ['empty string', ''],
      ['single character', '0'],
      ['non-hex characters', 'not-hex'],
      ['prefix only', '01'],
      ['unknown algorithm prefix', `03${'aa'.repeat(32)}`],
      ['ED25519 key one byte short', `01${'aa'.repeat(31)}`],
      ['ED25519 key one byte long', `01${'aa'.repeat(33)}`],
      ['SECP256K1 key with an ED25519 length', `02${'aa'.repeat(32)}`],
      ['non-hex body', `01${'zz'.repeat(32)}`],
      ['0x-prefixed hex', `0x01${'aa'.repeat(32)}`],
      ['leading whitespace', ` 01${'aa'.repeat(32)}`],
    ])('throws on %s, with the same message as the SDK', (_label, publicKey) => {
      let sdkMessage = '';
      expect(() => {
        try {
          sdkAccountHash(publicKey);
        } catch (error) {
          sdkMessage = (error as Error).message;
          throw error;
        }
      }).toThrow();

      expect(() => getAccountHashFromPublicKey(publicKey)).toThrow(sdkMessage);
    });

    it('throws rather than hashing garbage for arbitrary non-key strings', async () => {
      await fc.assert(
        fc.property(
          fc.string().filter(value => !/^0(1[0-9a-fA-F]{64}|2[0-9a-fA-F]{66})$/.test(value)),
          value => {
            expect(() => getAccountHashFromPublicKey(value)).toThrow();
          },
        ),
      );
    });
  });
});
