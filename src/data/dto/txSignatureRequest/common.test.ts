import {
  Args,
  CLTypeString,
  CLTypeUInt512,
  CLValue,
  ContractCallBuilder,
  Conversions,
  Key,
  KeyAlgorithm,
  PrivateKey,
  SessionBuilder,
} from 'casper-js-sdk';
import {
  checkIsWasmProxyTx,
  getAccountHashesFromTxSignatureRequest,
  getContractInfo,
  getNftTokenIdsFromArguments,
  getWasmProxyContractPackageHash,
} from './common';
import { getTxSignatureRequestCep18Action } from './actions/cep18Action';
import { getHashByType } from '../common';
import type { ITxSignatureRequest } from '../../../domain';

const PUBLIC_KEY = '0106956df3aba7115e28271d053205ec7f33cab259f8e2da2f38150f0ece65a2a8';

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

  it('includes the owner of a transfer_from CEP18 action', () => {
    const owner = 'bb'.repeat(32);
    const tx = new ContractCallBuilder()
      .byPackageHash('7f'.repeat(32))
      .entryPoint('transfer_from')
      .from(PrivateKey.generate(KeyAlgorithm.ED25519).publicKey)
      .chainName('casper-test')
      .payment(2_500_000_000)
      .runtimeArgs(
        Args.fromMap({
          owner: CLValue.newCLKey(Key.newKey(`account-hash-${owner}`)),
          recipient: CLValue.newCLKey(Key.newKey(`account-hash-${'aa'.repeat(32)}`)),
          amount: CLValue.newCLUInt256('1000'),
        }),
      )
      .build();

    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({ action: getTxSignatureRequestCep18Action(tx, {}, null) }),
    );

    expect(hashes).toContain(owner);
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

  it('includes recipient, owner and account links of an NFT action', () => {
    const recipient = 'aa'.repeat(32);
    const owner = 'bb'.repeat(32);
    const linked = 'cc'.repeat(32);
    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({
        action: {
          type: 'NFT',
          recipientKey: recipient,
          recipientKeyType: 'accountHash',
          ownerKey: owner,
          ownerKeyType: 'accountHash',
          args: { operator: { type: 'accountLink', value: linked } },
        } as never,
      }),
    );

    expect(hashes).toEqual(
      expect.arrayContaining([
        getHashByType(recipient, 'accountHash'),
        getHashByType(owner, 'accountHash'),
        getHashByType(linked, 'accountHash'),
      ]),
    );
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

  const DELEGATOR_KEY = '01' + 'd4'.repeat(32);
  const VALIDATOR_KEY = '01' + 'a1'.repeat(32);

  it('includes reservation delegators and validators for AUCTION action', () => {
    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({
        action: {
          type: 'AUCTION',
          fromValidator: null,
          toValidator: null,
          args: {},
          reservations: [
            { delegatorKind: 'publicKey', delegator: DELEGATOR_KEY, validator: VALIDATOR_KEY },
          ],
        } as never,
      }),
    );

    expect(hashes).toEqual(
      expect.arrayContaining([
        getHashByType(DELEGATOR_KEY, 'publicKey'),
        getHashByType(VALIDATOR_KEY, 'publicKey'),
      ]),
    );
  });

  it('skips a purse delegator of an AUCTION reservation', () => {
    const purse = 'e5'.repeat(32);
    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({
        action: {
          type: 'AUCTION',
          fromValidator: null,
          toValidator: null,
          args: {},
          reservations: [{ delegatorKind: 'purse', delegator: purse, validator: VALIDATOR_KEY }],
        } as never,
      }),
    );

    expect(hashes).toContain(getHashByType(VALIDATOR_KEY, 'publicKey'));
    expect(hashes).not.toContain(purse);
  });

  it('includes account links from AUCTION args', () => {
    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({
        action: {
          type: 'AUCTION',
          fromValidator: null,
          toValidator: null,
          reservations: null,
          args: { delegator: { type: 'accountLink', value: DELEGATOR_KEY } },
        } as never,
      }),
    );

    expect(hashes).toContain(getHashByType(DELEGATOR_KEY, 'publicKey'));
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

  it('includes account links listed in the proxyArgs of a WASM_PROXY action', () => {
    const ownerHash = 'dd'.repeat(32);
    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({
        action: {
          type: 'WASM_PROXY',
          args: {},
          proxyArgs: { owner: { type: 'accountLink', value: ownerHash } },
        } as never,
      }),
    );

    expect(hashes).toContain(getHashByType(ownerHash, 'accountHash'));
  });

  it('includes account links from both the args and the proxyArgs of a WASM_PROXY action', () => {
    const recipientHash = 'ee'.repeat(32);
    const ownerHash = 'dd'.repeat(32);
    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({
        action: {
          type: 'WASM_PROXY',
          args: { recipient: { type: 'accountLink', value: recipientHash } },
          proxyArgs: { owner: { type: 'accountLink', value: ownerHash } },
        } as never,
      }),
    );

    expect(hashes).toContain(getHashByType(recipientHash, 'accountHash'));
    expect(hashes).toContain(getHashByType(ownerHash, 'accountHash'));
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

describe('getNftTokenIdsFromArguments', () => {
  it('returns every token ID key of a tokens map, including "__proto__"', () => {
    const tokens = CLValue.newCLMap(CLTypeString, CLTypeUInt512);
    tokens.map!.append(CLValue.newCLString('__proto__'), CLValue.newCLUInt512('1'));
    tokens.map!.append(CLValue.newCLString('42'), CLValue.newCLUInt512('2'));
    const tx = new ContractCallBuilder()
      .byPackageHash('ab'.repeat(32))
      .entryPoint('make_offer')
      .from(PrivateKey.generate(KeyAlgorithm.ED25519).publicKey)
      .chainName('casper-test')
      .payment(2_500_000_000)
      .runtimeArgs(Args.fromMap({ tokens }))
      .build();

    expect(getNftTokenIdsFromArguments(tx)).toEqual(['__proto__', '42']);
  });
});

describe('getWasmProxyContractPackageHash', () => {
  const P = 'e6e783a9ae53d220e33a23ccb6f3717a0045efbd274f3c32507e4277ec5da62d';
  const Q = 'ff'.repeat(32);
  const bytes = (hex: string) => CLValue.newCLByteArray(Conversions.decodeBase16(hex));
  const hashOf = (args: Record<string, CLValue>) =>
    getWasmProxyContractPackageHash(Args.fromMap(args))?.toString() ?? null;

  it('uses contract_package_hash alone', () => {
    expect(hashOf({ contract_package_hash: bytes(P) })).toBe(P);
  });

  it('uses package_hash alone', () => {
    expect(hashOf({ package_hash: bytes(P) })).toBe(P);
  });

  it('uses contract_package_hash when both are equal', () => {
    expect(hashOf({ contract_package_hash: bytes(P), package_hash: bytes(P) })).toBe(P);
  });

  it.each([
    ['an upper-case hash- string', () => CLValue.newCLString(`hash-${P.toUpperCase()}`)],
    ['a 0x string', () => CLValue.newCLString(`0x${P}`)],
    ['a contract-package- string', () => CLValue.newCLString(`contract-package-${P}`)],
    ['a package key', () => CLValue.newCLKey(Key.newKey(`package-${P}`))],
  ])('treats %s of the same hash as equal', (_, packageHash) => {
    expect(hashOf({ contract_package_hash: bytes(P), package_hash: packageHash() })).toBe(P);
  });

  it('returns null when both are present and differ', () => {
    expect(hashOf({ contract_package_hash: bytes(P), package_hash: bytes(Q) })).toBeNull();
  });

  it('returns null when neither is present', () => {
    expect(hashOf({})).toBeNull();
  });

  it.each([
    ['an Any', () => CLValue.newCLAny(Conversions.decodeBase16(P))],
    ['a String', () => CLValue.newCLString(P)],
    ['a package Key', () => CLValue.newCLKey(Key.newKey(`package-${P}`))],
    ['a 31-byte ByteArray', () => CLValue.newCLByteArray(Conversions.decodeBase16(P.slice(2)))],
  ])('returns null when the only package arg is %s', (_, value) => {
    expect(hashOf({ contract_package_hash: value() })).toBeNull();
    expect(hashOf({ package_hash: value() })).toBeNull();
  });

  it('returns null when contract_package_hash is not a 32-byte ByteArray, even if package_hash is', () => {
    expect(
      hashOf({ contract_package_hash: CLValue.newCLString(P), package_hash: bytes(P) }),
    ).toBeNull();
  });

  it('is not recognised as a proxy tx when the package arg is an Any', () => {
    const tx = new SessionBuilder()
      .wasm(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))
      .from(PrivateKey.generate(KeyAlgorithm.ED25519).publicKey)
      .chainName('casper-test')
      .payment(15_000_000_000)
      .runtimeArgs(
        Args.fromMap({
          contract_package_hash: CLValue.newCLAny(Conversions.decodeBase16(P)),
          entry_point: CLValue.newCLString('buy'),
        }),
      )
      .build();

    expect(checkIsWasmProxyTx(tx, true)).toBe(false);
  });

  it('is not recognised as a proxy tx when the package hashes differ', () => {
    const tx = new SessionBuilder()
      .wasm(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))
      .from(PrivateKey.generate(KeyAlgorithm.ED25519).publicKey)
      .chainName('casper-test')
      .payment(15_000_000_000)
      .runtimeArgs(
        Args.fromMap({
          contract_package_hash: bytes(P),
          package_hash: bytes(Q),
          entry_point: CLValue.newCLString('buy'),
        }),
      )
      .build();

    expect(checkIsWasmProxyTx(tx, true)).toBe(false);
  });

  const KEY_A = 'aa'.repeat(32);
  const KEY_B = 'bb'.repeat(32);

  it('includes the keys of a decoded ASSOCIATED_KEYS update', () => {
    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({
        action: {
          type: 'ASSOCIATED_KEYS',
          args: {},
          keysUpdate: { keys: [{ accountHash: KEY_A }, { accountHash: KEY_B }] },
        } as never,
      }),
    );

    expect(hashes).toEqual(expect.arrayContaining([KEY_A, KEY_B]));
  });

  it('includes account links from ASSOCIATED_KEYS fallback args', () => {
    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({
        action: {
          type: 'ASSOCIATED_KEYS',
          keysUpdate: null,
          args: { account: { type: 'accountLink', value: KEY_A } },
        } as never,
      }),
    );

    expect(hashes).toContain(KEY_A);
  });

  it('returns only signer hashes for ASSOCIATED_KEYS without keys', () => {
    const hashes = getAccountHashesFromTxSignatureRequest(
      baseRequest({
        action: { type: 'ASSOCIATED_KEYS', keysUpdate: null, args: {} } as never,
      }),
    );

    expect(hashes).not.toContain(KEY_A);
    expect(hashes.length).toBeGreaterThan(0);
  });
});
