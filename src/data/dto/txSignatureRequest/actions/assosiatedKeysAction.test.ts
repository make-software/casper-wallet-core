import fs from 'fs';
import path from 'path';
import {
  Args,
  CasperNetworkName,
  CLTypeKey,
  CLTypeUInt8,
  CLValue,
  ContractCallBuilder,
  Key,
  PublicKey,
  Transaction,
} from 'casper-js-sdk';

import { TxSignatureRequestDto, type TxSignatureRequestDtoProps } from '../TxSignatureRequestDto';
import { isTxSignatureRequestAssociatedKeysAction } from '../../../../utils';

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

const actionOf = (tx: Transaction, overrides: Partial<TxSignatureRequestDtoProps> = {}) => {
  const { action } = new TxSignatureRequestDto({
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
