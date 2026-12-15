import fs from 'fs';
import path from 'path';
import {
  Args,
  CasperNetworkName,
  CLTypeKey,
  CLTypeString,
  CLTypeUInt32,
  CLTypeUInt8,
  CLValue,
  ContractCallBuilder,
  EntryPointType,
  Key,
  PublicKey,
  StateGetAccountInfo,
  Transaction,
} from 'casper-js-sdk';

import { TxSignatureRequestDto, type TxSignatureRequestDtoProps } from '../TxSignatureRequestDto';
import { isTxSignatureRequestAssociatedKeysAction } from '../../../../utils';
import { IAccountInfo } from '../../../../domain';

const FIXTURES_DIR = path.resolve(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  '__fixtures__',
  'transactions',
);
const SENDER = (
  JSON.parse(fs.readFileSync(`${FIXTURES_DIR}/index.json`, 'utf8')) as { signingKey: string }
).signingKey;
const PACKAGE_HASH = 'ff9c3c0c447d2e3a79c02e13d048c03f6fac8a911fdc04118cc754c84ef6259e';
const KEY_A = 'aa'.repeat(32);
const KEY_B = 'bb'.repeat(32);

const accountKeys = (hashes: string[]) =>
  CLValue.newCLList(
    CLTypeKey,
    hashes.map(hash => CLValue.newCLKey(Key.newKey(`account-hash-${hash}`))),
  );

const weights = (values: number[]) =>
  CLValue.newCLList(
    CLTypeUInt8,
    values.map(value => CLValue.newCLUint8(value)),
  );

const setKeysArgs = (overrides: Record<string, CLValue> = {}) => ({
  deployment_threshold: CLValue.newCLUint8(2),
  key_management_threshold: CLValue.newCLUint8(3),
  keys: accountKeys([KEY_A, KEY_B]),
  weights: weights([1, 2]),
  ...overrides,
});

const buildTx = (entryPoint: string, args: Record<string, CLValue>, legacy = false) => {
  const builder = new ContractCallBuilder()
    .from(PublicKey.fromHex(SENDER))
    .byPackageHash(PACKAGE_HASH)
    .entryPoint(entryPoint)
    .runtimeArgs(Args.fromMap(args))
    .payment(3_000_000_000)
    .chainName(CasperNetworkName.Testnet);
  const tx = legacy ? builder.buildFor1_5() : builder.build();

  return Transaction.fromJSON(JSON.parse(JSON.stringify(tx)));
};

const requestOf = (tx: Transaction, overrides: Partial<TxSignatureRequestDtoProps> = {}) =>
  new TxSignatureRequestDto({
    tx,
    network: 'testnet',
    signingPublicKeyHex: SENDER,
    csprFiatRate: '0.05',
    accountInfoMap: {},
    contractPackage: null,
    collectionContractPackage: null,
    rpcAccountInfo: null,
    isWasmProxyOnApi: false,
    ...overrides,
  });

const actionOf = (tx: Transaction, overrides: Partial<TxSignatureRequestDtoProps> = {}) => {
  const { action } = requestOf(tx, overrides);

  if (!isTxSignatureRequestAssociatedKeysAction(action)) {
    throw new Error(`expected ASSOCIATED_KEYS, got ${action.type}`);
  }

  return action;
};

describe('getTxSignatureRequestAssociatedKeysAction', () => {
  it('decodes set_associated_keys into keys, weights and thresholds', () => {
    const action = actionOf(buildTx('set_associated_keys', setKeysArgs()));

    expect(action.entryPoint).toBe('set_associated_keys');
    expect(Object.keys(action.args).sort()).toEqual([
      'deployment_threshold',
      'key_management_threshold',
      'keys',
      'weights',
    ]);
    expect(action.keysUpdate?.keys.map(key => [key.accountHash, key.weight])).toEqual([
      [KEY_A, 1],
      [KEY_B, 2],
    ]);
    expect(action.keysUpdate?.deploymentThreshold.value).toBe(2);
    expect(action.keysUpdate?.keyManagementThreshold.value).toBe(3);
  });

  it('marks every key unknown when the sender account is not available', () => {
    const { keysUpdate } = actionOf(buildTx('set_associated_keys', setKeysArgs()));

    expect(keysUpdate?.isCurrentStateKnown).toBe(false);
    expect(keysUpdate?.keys.map(key => [key.kind, key.currentWeight])).toEqual([
      ['unknown', null],
      ['unknown', null],
    ]);
    expect(keysUpdate?.deploymentThreshold.currentValue).toBeNull();
    expect(keysUpdate?.keyManagementThreshold.currentValue).toBeNull();
  });

  it('exposes entry point and args of any other entry point without a keys update', () => {
    const action = actionOf(
      buildTx('add_associated_key', {
        account: CLValue.newCLKey(Key.newKey(`account-hash-${KEY_A}`)),
        weight: CLValue.newCLUint8(255),
      }),
    );

    expect(action.entryPoint).toBe('add_associated_key');
    expect(action.args.account).toMatchObject({ type: 'accountLink', value: KEY_A });
    expect(action.args.weight).toEqual({ type: 'number', value: '255' });
    expect(action.keysUpdate).toBeNull();
  });

  it('returns no keys update for set_associated_keys without arguments', () => {
    const action = actionOf(buildTx('set_associated_keys', {}));

    expect(action.entryPoint).toBe('set_associated_keys');
    expect(action.args).toEqual({});
    expect(action.keysUpdate).toBeNull();
  });

  it('returns no keys update when keys and weights differ in length', () => {
    const action = actionOf(buildTx('set_associated_keys', setKeysArgs({ weights: weights([1]) })));

    expect(action.keysUpdate).toBeNull();
    expect(Object.keys(action.args)).toHaveLength(4);
  });

  it('returns no keys update when an unexpected argument is present', () => {
    const action = actionOf(
      buildTx('set_associated_keys', setKeysArgs({ note: CLValue.newCLString('x') })),
    );

    expect(action.keysUpdate).toBeNull();
    expect(Object.keys(action.args)).toHaveLength(5);
  });

  it('returns no keys update when a threshold is not a U8', () => {
    const action = actionOf(
      buildTx('set_associated_keys', setKeysArgs({ deployment_threshold: CLValue.newCLUInt32(2) })),
    );

    expect(action.keysUpdate).toBeNull();
  });

  it('returns no keys update when a key is not an account key', () => {
    const mixedKeys = CLValue.newCLList(CLTypeKey, [
      CLValue.newCLKey(Key.newKey(`account-hash-${KEY_A}`)),
      CLValue.newCLKey(Key.newKey(`hash-${KEY_B}`)),
    ]);
    const action = actionOf(buildTx('set_associated_keys', setKeysArgs({ keys: mixedKeys })));

    expect(action.keysUpdate).toBeNull();
  });

  it.each([
    ['keys', { keys: CLValue.newCLList(CLTypeString, []), weights: weights([]) }],
    ['weights', { keys: accountKeys([]), weights: CLValue.newCLList(CLTypeUInt32, []) }],
  ])('returns no keys update when an empty %s list declares another element type', (_, lists) => {
    const action = actionOf(buildTx('set_associated_keys', setKeysArgs(lists)));

    expect(action.keysUpdate).toBeNull();
  });

  it('decodes an empty key list as an update with no keys', () => {
    const action = actionOf(
      buildTx('set_associated_keys', setKeysArgs({ keys: accountKeys([]), weights: weights([]) })),
    );

    expect(action.keysUpdate).not.toBeNull();
    expect(action.keysUpdate?.keys).toEqual([]);
  });

  it('keeps duplicate keys as separate rows in call order', () => {
    const action = actionOf(
      buildTx(
        'set_associated_keys',
        setKeysArgs({ keys: accountKeys([KEY_A, KEY_A]), weights: weights([1, 3]) }),
      ),
    );

    expect(action.keysUpdate?.keys.map(key => [key.accountHash, key.weight])).toEqual([
      [KEY_A, 1],
      [KEY_A, 3],
    ]);
  });

  it('decodes the same call built as a legacy deploy', () => {
    const action = actionOf(buildTx('set_associated_keys', setKeysArgs(), true));

    expect(action.entryPoint).toBe('set_associated_keys');
    expect(action.keysUpdate?.keys.map(key => [key.accountHash, key.weight])).toEqual([
      [KEY_A, 1],
      [KEY_B, 2],
    ]);
    expect(action.keysUpdate?.deploymentThreshold.value).toBe(2);
  });
});

const SENDER_HASH = PublicKey.fromHex(SENDER).accountHash().toHex();

const accountState = (
  keys: Array<[string, number]>,
  thresholds = { deployment: 1, keyManagement: 1 },
) =>
  ({
    account: {
      associatedKeys: keys.map(([hash, weight]) => ({
        accountHash: { toHex: () => hash },
        weight,
      })),
      actionThresholds: thresholds,
    },
  }) as unknown as StateGetAccountInfo;

const setKeys = (keys: Array<[string, number]>) =>
  buildTx(
    'set_associated_keys',
    setKeysArgs({
      keys: accountKeys(keys.map(([hash]) => hash)),
      weights: weights(keys.map(([, weight]) => weight)),
    }),
  );

const rows = (tx: Transaction, rpcAccountInfo: StateGetAccountInfo | null) =>
  actionOf(tx, { rpcAccountInfo }).keysUpdate?.keys.map(key => [
    key.accountHash,
    key.kind,
    key.weight,
    key.currentWeight,
  ]);

describe('getTxSignatureRequestAssociatedKeysAction — comparison with the sender account', () => {
  it('marks a new key added and an untouched key unchanged', () => {
    const tx = setKeys([
      [SENDER_HASH, 1],
      [KEY_A, 1],
    ]);

    expect(rows(tx, accountState([[SENDER_HASH, 1]]))).toEqual([
      [SENDER_HASH, 'unchanged', 1, 1],
      [KEY_A, 'added', 1, null],
    ]);
    expect(
      actionOf(tx, { rpcAccountInfo: accountState([[SENDER_HASH, 1]]) }).keysUpdate
        ?.isCurrentStateKnown,
    ).toBe(true);
  });

  it('marks a key with a different weight updated', () => {
    expect(rows(setKeys([[SENDER_HASH, 3]]), accountState([[SENDER_HASH, 1]]))).toEqual([
      [SENDER_HASH, 'updated', 3, 1],
    ]);
  });

  it('appends associated keys absent from the call as omitted, in account order', () => {
    const state = accountState([
      [SENDER_HASH, 1],
      [KEY_B, 1],
    ]);

    expect(rows(setKeys([[KEY_A, 1]]), state)).toEqual([
      [KEY_A, 'added', 1, null],
      [SENDER_HASH, 'omitted', null, 1],
      [KEY_B, 'omitted', null, 1],
    ]);
  });

  it('gives each threshold its current value', () => {
    const { keysUpdate } = actionOf(setKeys([[SENDER_HASH, 1]]), {
      rpcAccountInfo: accountState([[SENDER_HASH, 1]], { deployment: 1, keyManagement: 4 }),
    });

    expect(keysUpdate?.deploymentThreshold).toEqual({ value: 2, currentValue: 1 });
    expect(keysUpdate?.keyManagementThreshold).toEqual({ value: 3, currentValue: 4 });
  });

  it('labels named and omitted keys from the account info map', () => {
    const info = (accountHash: string, name: string): IAccountInfo => ({
      id: accountHash,
      accountHash,
      publicKey: '',
      name,
      brandingLogo: null,
      csprName: null,
      csprNameExpiresAt: null,
      explorerLink: null,
    });
    const { keysUpdate } = actionOf(setKeys([[KEY_A, 1]]), {
      rpcAccountInfo: accountState([[KEY_B, 1]]),
      accountInfoMap: { [KEY_A]: info(KEY_A, 'Alice'), [KEY_B]: info(KEY_B, 'Bob') },
    });

    expect(keysUpdate?.keys.map(key => [key.kind, key.accountInfo?.name])).toEqual([
      ['added', 'Alice'],
      ['omitted', 'Bob'],
    ]);
  });

  it('marks both rows of a duplicated new key added', () => {
    const tx = setKeys([
      [KEY_A, 1],
      [KEY_A, 3],
    ]);

    expect(rows(tx, accountState([[SENDER_HASH, 1]]))).toEqual([
      [KEY_A, 'added', 1, null],
      [KEY_A, 'added', 3, null],
      [SENDER_HASH, 'omitted', null, 1],
    ]);
  });

  it('leaves every key unknown without an account', () => {
    expect(rows(setKeys([[KEY_A, 1]]), null)).toEqual([[KEY_A, 'unknown', 1, null]]);
  });

  it('builds no keys update for another entry point even with an account', () => {
    const tx = buildTx('add_associated_key', {
      account: CLValue.newCLKey(Key.newKey(`account-hash-${KEY_A}`)),
      weight: CLValue.newCLUint8(255),
    });

    expect(
      actionOf(tx, { rpcAccountInfo: accountState([[SENDER_HASH, 1]]) }).keysUpdate,
    ).toBeNull();
  });
});

describe('associated-keys account authority', () => {
  const authorityOf = (tx: Transaction) =>
    requestOf(tx, { targetEntryPointType: EntryPointType.Caller }).accountAuthority;

  it('raises no authority warning for a decoded set_associated_keys call', () => {
    expect(authorityOf(buildTx('set_associated_keys', setKeysArgs()))).toEqual([]);
  });

  it.each([
    ['an extra argument', setKeysArgs({ memo: CLValue.newCLString('x') })],
    ['weights of another type', setKeysArgs({ weights: CLValue.newCLString('\u0001') })],
  ])('warns about the caller entry point when the call has %s', (_, args) => {
    expect(authorityOf(buildTx('set_associated_keys', args))).toEqual(['callerEntryPoint']);
  });

  it('warns about the caller entry point for another entry point of the contract', () => {
    const tx = buildTx('add_associated_key', {
      account: CLValue.newCLKey(Key.newKey(`account-hash-${KEY_A}`)),
      weight: CLValue.newCLUint8(255),
    });

    expect(authorityOf(tx)).toEqual(['callerEntryPoint']);
  });
});
