import {
  Args,
  CLTypeUInt256,
  CLValue,
  ContractCallBuilder,
  Key,
  KeyAlgorithm,
  PrivateKey,
  Transaction,
} from 'casper-js-sdk';
import { getTxSignatureRequestNFTAction } from './nftAction';
import type { IAccountInfo, NftStandard } from '../../../../domain';

const PACKAGE_HASH = '6ca070c78d4eb468b4db4cbc5cadd815c35e15019a841c137372a88d7e247d1d';
const A = 'aa'.repeat(32);
const B = 'bb'.repeat(32);
const C = 'cc'.repeat(32);
const D = 'dd'.repeat(32);

const accountKey = (hash: string) => CLValue.newCLKey(Key.newKey(`account-hash-${hash}`));
const u64 = CLValue.newCLUint64(7);
const u256 = CLValue.newCLUInt256('7');
const tokenIds = CLValue.newCLList(CLTypeUInt256, [CLValue.newCLUInt256('7')]);

const buildTx = (entryPoint: string, args: Record<string, CLValue>): Transaction =>
  new ContractCallBuilder()
    .byPackageHash(PACKAGE_HASH)
    .entryPoint(entryPoint)
    .from(PrivateKey.generate(KeyAlgorithm.ED25519).publicKey)
    .chainName('casper-test')
    .payment(2_500_000_000)
    .runtimeArgs(Args.fromMap(args))
    .build();

const run = (
  standard: NftStandard,
  entryPoint: string,
  args: Record<string, CLValue>,
  accountInfoMap: Record<string, IAccountInfo> = {},
) =>
  getTxSignatureRequestNFTAction(buildTx(entryPoint, args), accountInfoMap, null, null, standard);

describe('getTxSignatureRequestNFTAction - parties', () => {
  it('shows target_key and source_key for a CEP-78 transfer', () => {
    const action = run('CEP78', 'transfer', {
      source_key: accountKey(B),
      target_key: accountKey(A),
      token_id: u64,
    });

    expect(action.recipientKey).toBe(A);
    expect(action.ownerKey).toBe(B);
  });

  it('shows target_key and source_key for a CEP-78 transfer with decoy arguments', () => {
    const action = run('CEP78', 'transfer', {
      source_key: accountKey(B),
      target_key: accountKey(A),
      recipient: accountKey(C),
      owner: accountKey(D),
      token_id: u64,
    });

    expect(action.recipientKey).toBe(A);
    expect(action.ownerKey).toBe(B);
    expect(action.ownerKeyType).toBe('accountHash');
    expect(Object.keys(action.args)).toEqual(expect.arrayContaining(['owner', 'recipient']));
  });

  it('shows to and from for a CEP-95 transfer_from with a decoy recipient', () => {
    const action = run('CEP95', 'transfer_from', {
      from: accountKey(B),
      to: accountKey(A),
      recipient: accountKey(C),
      token_id: u256,
    });

    expect(action.recipientKey).toBe(A);
    expect(action.ownerKey).toBe(B);
    expect(Object.keys(action.args)).toEqual(expect.arrayContaining(['recipient']));
    expect(action.args).not.toHaveProperty('to');
    expect(action.args).not.toHaveProperty('from');
  });

  it('shows to and from for a CEP-95 safe_transfer_from and lists data', () => {
    const action = run('CEP95', 'safe_transfer_from', {
      from: accountKey(B),
      to: accountKey(A),
      token_id: u256,
      data: CLValue.newCLString('x'),
    });

    expect(action.recipientKey).toBe(A);
    expect(action.ownerKey).toBe(B);
    expect(Object.keys(action.args)).toEqual(expect.arrayContaining(['data']));
  });

  it('shows spender for a CEP-95 approve and lists operator', () => {
    const action = run('CEP95', 'approve', {
      spender: accountKey(C),
      operator: accountKey(D),
      token_id: u256,
    });

    expect(action.recipientKey).toBe(C);
    expect(action.ownerKey).toBeNull();
    expect(Object.keys(action.args)).toEqual(expect.arrayContaining(['operator']));
  });

  it('shows operator for a CEP-95 set_approval_for_all and lists approved', () => {
    const action = run('CEP95', 'set_approval_for_all', {
      operator: accountKey(C),
      approved: CLValue.newCLValueBool(true),
    });

    expect(action.recipientKey).toBe(C);
    expect(Object.keys(action.args)).toEqual(expect.arrayContaining(['approved']));
  });

  it('shows spender for a CEP-78 approve', () => {
    const action = run('CEP78', 'approve', { spender: accountKey(C), token_id: u64 });

    expect(action.recipientKey).toBe(C);
  });

  it('shows no recipient for a CEP-78 approve with the old operator name', () => {
    const action = run('CEP78', 'approve', { operator: accountKey(C), token_id: u64 });

    expect(action.recipientKey).toBe('');
    expect(action.recipientKeyType).toBe('accountHash');
    expect(Object.keys(action.args)).toEqual(expect.arrayContaining(['operator']));
  });

  it('shows operator for a CEP-78 set_approval_for_all', () => {
    const action = run('CEP78', 'set_approval_for_all', {
      operator: accountKey(C),
      approve_all: CLValue.newCLValueBool(true),
    });

    expect(action.recipientKey).toBe(C);
  });

  it('shows token_owner for a CEP-78 mint', () => {
    const action = run('CEP78', 'mint', {
      token_owner: accountKey(A),
      token_meta_data: CLValue.newCLString('{}'),
    });

    expect(action.recipientKey).toBe(A);
    expect(action.ownerKey).toBeNull();
  });

  it('shows no recipient for a CEP-78 burn', () => {
    const action = run('CEP78', 'burn', { token_id: u64 });

    expect(action.recipientKey).toBe('');
    expect(action.ownerKey).toBeNull();
  });

  it('shows recipient for a CEP-47 transfer', () => {
    const action = run('CEP47', 'transfer', { recipient: accountKey(A), token_ids: tokenIds });

    expect(action.recipientKey).toBe(A);
  });

  it('shows sender and recipient for a CEP-47 transfer_from', () => {
    const action = run('CEP47', 'transfer_from', {
      sender: accountKey(B),
      recipient: accountKey(A),
      token_ids: tokenIds,
    });

    expect(action.recipientKey).toBe(A);
    expect(action.ownerKey).toBe(B);
  });

  it('shows spender for a CEP-47 approve', () => {
    const action = run('CEP47', 'approve', { spender: accountKey(C), token_ids: tokenIds });

    expect(action.recipientKey).toBe(C);
  });

  it('shows recipient for a CEP-47 mint', () => {
    const action = run('CEP47', 'mint', {
      recipient: accountKey(A),
      token_ids: tokenIds,
      token_metas: CLValue.newCLString('{}'),
    });

    expect(action.recipientKey).toBe(A);
  });

  it('shows owner as recipient and owner for a CEP-47 burn', () => {
    const action = run('CEP47', 'burn', { owner: accountKey(B), token_ids: tokenIds });

    expect(action.recipientKey).toBe(B);
    expect(action.ownerKey).toBe(B);
  });

  it('matches the entry point case-insensitively', () => {
    const action = run('CEP95', 'Transfer_From', {
      from: accountKey(B),
      to: accountKey(A),
      token_id: u256,
    });

    expect(action.recipientKey).toBe(A);
    expect(action.ownerKey).toBe(B);
  });

  it('shows no recipient when the party argument is not a Key', () => {
    const action = run('CEP95', 'transfer_from', {
      from: accountKey(B),
      to: CLValue.newCLString(A),
      token_id: u256,
    });

    expect(action.recipientKey).toBe('');
    expect(Object.keys(action.args)).toEqual(expect.arrayContaining(['to']));
  });

  it('shows no parties for an entry point missing from the standard table', () => {
    const action = run('CEP47', 'set_approval_for_all', { operator: accountKey(C) });

    expect(action.recipientKey).toBe('');
    expect(action.ownerKey).toBeNull();
    expect(Object.keys(action.args)).toEqual(expect.arrayContaining(['operator']));
  });

  it('enriches the owner from the account info map', () => {
    const info = { accountHash: B, publicKey: '01aa', name: 'Bob' } as unknown as IAccountInfo;
    const action = run(
      'CEP95',
      'transfer_from',
      { from: accountKey(B), to: accountKey(A), token_id: u256 },
      { [B]: info },
    );

    expect(action.ownerAccountInfo).toBe(info);
    expect(action.ownerKey).toBe(B);
  });
});
