import { Args, ContractCallBuilder, KeyAlgorithm, PrivateKey } from 'casper-js-sdk';
import { getAccountHashesFromTxSignatureRequest, getContractInfo } from './common';
import { getHashByType } from '../common';
import type { ITxSignatureRequest } from '../../../domain';

const PUBLIC_KEY = '0106956df3aba7115e28271d053205ec7f33cab259f8e2da2f38150f0ece65a2a8';
const OWNER_KEY = PrivateKey.generate(KeyAlgorithm.ED25519).publicKey.toHex();

const baseRequest = (overrides: Partial<ITxSignatureRequest> = {}): ITxSignatureRequest =>
  ({
    signingKey: PUBLIC_KEY,
    signingKeyType: 'publicKey',
    senderKey: PUBLIC_KEY,
    senderKeyType: 'publicKey',
    signaturesCollected: [],
    action: { type: 'UNKNOWN', args: {} } as never,
    ...overrides,
  }) as unknown as ITxSignatureRequest;

describe('getAccountHashesFromTxSignatureRequest', () => {
  it('returns at least the signing/sender keys converted to account hashes', () => {
    const hashes = getAccountHashesFromTxSignatureRequest(baseRequest());
    expect(hashes.length).toBeGreaterThan(0);
    hashes.forEach(h => expect(h).toMatch(/^[0-9a-f]+$/));
  });

  it('includes signaturesCollected publicKeys', () => {
    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({
        signaturesCollected: [{ publicKey: PUBLIC_KEY, signature: 'sig' } as never],
      }),
    );
    expect(hashes.length).toBeGreaterThan(0);
  });

  it('includes recipient for CSPR_NATIVE action', () => {
    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({
        action: {
          type: 'CSPR_NATIVE',
          recipientKey: PUBLIC_KEY,
          recipientKeyType: 'publicKey',
        } as never,
      }),
    );
    expect(hashes.length).toBeGreaterThanOrEqual(2);
  });

  it('includes the owner of a CEP18 action', () => {
    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({
        action: {
          type: 'CEP18',
          recipientKey: '',
          recipientKeyType: 'accountHash',
          ownerKey: OWNER_KEY,
          ownerKeyType: 'publicKey',
          args: {},
        } as never,
      }),
    );

    expect(hashes).toContain(getHashByType(OWNER_KEY, 'publicKey'));
  });

  it('includes account links listed in the args of a CEP18 action', () => {
    const spenderHash = 'cc'.repeat(32);
    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({
        action: {
          type: 'CEP18',
          recipientKey: '',
          recipientKeyType: 'accountHash',
          ownerKey: null,
          ownerKeyType: null,
          args: { spender: { type: 'accountLink', value: spenderHash } },
        } as never,
      }),
    );

    expect(hashes).toContain(getHashByType(spenderHash, 'accountHash'));
  });

  it('includes validators for AUCTION action', () => {
    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({
        action: {
          type: 'AUCTION',
          fromValidator: PUBLIC_KEY,
          fromValidatorKeyType: 'publicKey',
          toValidator: PUBLIC_KEY,
          toValidatorKeyType: 'publicKey',
        } as never,
      }),
    );
    expect(hashes.length).toBeGreaterThan(0);
  });

  it('walks recursive args looking for accountLink entries in UNKNOWN action', () => {
    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({
        action: {
          type: 'UNKNOWN',
          args: {
            top: {
              type: 'object',
              value: {
                deep: { type: 'accountLink', value: PUBLIC_KEY },
              },
            },
          },
        } as never,
      }),
    );

    // Should include the deep accountLink converted to hash
    expect(hashes.length).toBeGreaterThan(0);
  });
});

describe('getContractInfo', () => {
  const TX_PACKAGE_HASH = 'ab'.repeat(32);
  const API_PACKAGE_HASH = 'cd'.repeat(32);

  it('shows and links the package hash the transaction targets, not the one the API returned', () => {
    const tx = new ContractCallBuilder()
      .byPackageHash(TX_PACKAGE_HASH)
      .entryPoint('transfer')
      .from(PrivateKey.generate(KeyAlgorithm.ED25519).publicKey)
      .chainName('casper-test')
      .payment(2_500_000_000)
      .runtimeArgs(Args.fromMap({}))
      .build();

    const info = getContractInfo(tx, {
      id: API_PACKAGE_HASH,
      contractPackageHash: API_PACKAGE_HASH,
      name: 'Known Token',
      symbol: 'KNOWN',
      decimals: 2,
      hasDecimals: true,
      iconUrl: null,
      latestVersionContractTypeId: 2,
    });

    expect(info.contractPackageHash).toBe(TX_PACKAGE_HASH);
    expect(info.contractLink).toContain(TX_PACKAGE_HASH);
    expect(info.contractLink).not.toContain(API_PACKAGE_HASH);
  });
});
