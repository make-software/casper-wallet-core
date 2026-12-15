import {
  Args,
  CLTypeList,
  CLTypeString,
  CLTypeUInt256,
  CLTypeUInt64,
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
    expect(Object.keys(action.args).sort()).toEqual(['owner', 'recipient']);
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
    expect(Object.keys(action.args)).toEqual(['recipient']);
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
    expect(action.nftTokenIds).toEqual(['7']);
    expect(action.amountOfNFTs).toBe(1);
    expect(action.isTokenUnknown).toBe(false);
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

describe('getTxSignatureRequestNFTAction - token', () => {
  const parties = { source_key: accountKey(B), target_key: accountKey(A) };
  const u256List = (...ids: string[]) =>
    CLValue.newCLList(
      CLTypeUInt256,
      ids.map(id => CLValue.newCLUInt256(id)),
    );
  const u64List = (id: number) => CLValue.newCLList(CLTypeUInt64, [CLValue.newCLUint64(id)]);
  const hash = CLValue.newCLString('abc');

  it('shows token_id for a CEP-78 transfer in id mode', () => {
    const action = run('CEP78', 'transfer', { ...parties, token_id: u64 });

    expect(action.nftTokenIds).toEqual(['7']);
    expect(action.amountOfNFTs).toBe(1);
    expect(action.isTokenUnknown).toBe(false);
    expect(action.args).not.toHaveProperty('token_id');
  });

  it('shows token_hash for a CEP-78 transfer in hash mode', () => {
    const action = run('CEP78', 'transfer', { ...parties, token_hash: hash });

    expect(action.nftTokenIds).toEqual(['abc']);
    expect(action.amountOfNFTs).toBe(1);
    expect(action.isTokenUnknown).toBe(false);
    expect(action.args).not.toHaveProperty('token_hash');
  });

  it('ignores token_ids and tokens decoys in CEP-78 id mode', () => {
    const action = run('CEP78', 'transfer', {
      ...parties,
      token_id: u64,
      token_ids: u64List(9),
      tokens: u64List(8),
    });

    expect(action.nftTokenIds).toEqual(['7']);
    expect(action.amountOfNFTs).toBe(1);
    expect(Object.keys(action.args).sort()).toEqual(['token_ids', 'tokens']);
  });

  it('shows an unknown token when a CEP-78 request carries both token_id and token_hash', () => {
    const action = run('CEP78', 'transfer', { ...parties, token_id: u64, token_hash: hash });

    expect(action.nftTokenIds).toEqual([]);
    expect(action.nftTokenUrlsMap).toEqual({});
    expect(action.amountOfNFTs).toBeNull();
    expect(action.isTokenUnknown).toBe(true);
    expect(Object.keys(action.args).sort()).toEqual(['token_hash', 'token_id']);
  });

  it('shows an unknown token when a CEP-78 token_id is not a U64', () => {
    const action = run('CEP78', 'transfer', { ...parties, token_id: u256 });

    expect(action.isTokenUnknown).toBe(true);
    expect(action.nftTokenIds).toEqual([]);
    expect(Object.keys(action.args)).toContain('token_id');
  });

  it('shows an unknown token when a CEP-78 transfer has no token argument', () => {
    const action = run('CEP78', 'transfer', parties);

    expect(action.nftTokenIds).toEqual([]);
    expect(action.amountOfNFTs).toBeNull();
    expect(action.isTokenUnknown).toBe(true);
    expect(action.nftTokenUrlsMap).toEqual({});
  });

  it('shows the token without a count for a CEP-78 approve', () => {
    const action = run('CEP78', 'approve', { spender: accountKey(C), token_id: u64 });

    expect(action.nftTokenIds).toEqual(['7']);
    expect(action.amountOfNFTs).toBeNull();
    expect(action.isTokenUnknown).toBe(false);
  });

  it('shows the token without a count for a CEP-78 update_token_meta', () => {
    const action = run('CEP78', 'update_token_meta', {
      token_hash: hash,
      token_meta_data: CLValue.newCLString('{}'),
    });

    expect(action.nftTokenIds).toEqual(['abc']);
    expect(action.amountOfNFTs).toBeNull();
  });

  it('shows the token and a count of one for a CEP-78 burn', () => {
    const action = run('CEP78', 'burn', { token_id: u64 });

    expect(action.nftTokenIds).toEqual(['7']);
    expect(action.amountOfNFTs).toBe(1);
  });

  it('counts one token and shows no id for a CEP-78 mint in id mode', () => {
    const action = run('CEP78', 'mint', {
      token_owner: accountKey(A),
      token_meta_data: CLValue.newCLString('{}'),
    });

    expect(action.nftTokenIds).toEqual([]);
    expect(action.amountOfNFTs).toBe(1);
    expect(action.isTokenUnknown).toBe(false);
  });

  it('shows token_hash for a CEP-78 mint in hash mode', () => {
    const action = run('CEP78', 'mint', {
      token_owner: accountKey(A),
      token_meta_data: CLValue.newCLString('{}'),
      token_hash: hash,
    });

    expect(action.nftTokenIds).toEqual(['abc']);
    expect(action.amountOfNFTs).toBe(1);
    expect(action.isTokenUnknown).toBe(false);
  });

  it('shows no token and no unknown flag for a CEP-78 set_approval_for_all', () => {
    const action = run('CEP78', 'set_approval_for_all', {
      operator: accountKey(C),
      approve_all: CLValue.newCLValueBool(true),
    });

    expect(action.nftTokenIds).toEqual([]);
    expect(action.amountOfNFTs).toBeNull();
    expect(action.isTokenUnknown).toBe(false);
  });

  it('keeps full precision for a CEP-95 U256 token_id', () => {
    const id = '1000000000000000000000';
    const action = run('CEP95', 'transfer_from', {
      from: accountKey(B),
      to: accountKey(A),
      token_id: CLValue.newCLUInt256(id),
    });

    expect(action.nftTokenIds).toEqual([id]);
    expect(action.amountOfNFTs).toBe(1);
  });

  it('ignores token_ids and token_hash decoys for CEP-95', () => {
    const action = run('CEP95', 'transfer_from', {
      from: accountKey(B),
      to: accountKey(A),
      token_id: CLValue.newCLUInt256('1'),
      token_ids: u256List('2'),
      token_hash: CLValue.newCLString('x'),
    });

    expect(action.nftTokenIds).toEqual(['1']);
    expect(action.amountOfNFTs).toBe(1);
    expect(Object.keys(action.args).sort()).toEqual(['token_hash', 'token_ids']);
  });

  it('shows an unknown token when a CEP-95 token_id is not a U256', () => {
    const action = run('CEP95', 'transfer_from', {
      from: accountKey(B),
      to: accountKey(A),
      token_id: CLValue.newCLUint64(1),
    });

    expect(action.isTokenUnknown).toBe(true);
  });

  it('lists every CEP-47 token_ids element without de-duplication', () => {
    const action = run('CEP47', 'transfer', {
      recipient: accountKey(A),
      token_ids: u256List('1', '2', '2'),
    });

    expect(action.nftTokenIds).toEqual(['1', '2', '2']);
    expect(action.amountOfNFTs).toBe(3);
  });

  it('ignores a token_id decoy for CEP-47', () => {
    const action = run('CEP47', 'transfer', {
      recipient: accountKey(A),
      token_ids: u256List('1'),
      token_id: CLValue.newCLUInt256('9'),
    });

    expect(action.nftTokenIds).toEqual(['1']);
    expect(action.amountOfNFTs).toBe(1);
    expect(Object.keys(action.args)).toEqual(['token_id']);
  });

  it('shows an unknown token for an empty CEP-47 token_ids list', () => {
    const action = run('CEP47', 'burn', { owner: accountKey(B), token_ids: u256List() });

    expect(action.isTokenUnknown).toBe(true);
  });

  it('shows an unknown token when a CEP-47 token_ids is not a list', () => {
    const action = run('CEP47', 'transfer', { recipient: accountKey(A), token_ids: u256 });

    expect(action.isTokenUnknown).toBe(true);
  });

  it('shows an unknown token when CEP-47 token_ids is not a List<U256>', () => {
    const action = run('CEP47', 'transfer', { recipient: accountKey(A), token_ids: u64List(1) });

    expect(action.isTokenUnknown).toBe(true);
    expect(action.nftTokenIds).toEqual([]);
    expect(Object.keys(action.args)).toContain('token_ids');
  });

  it.each<[NftStandard, string, Record<string, CLValue>, string[], number | null]>([
    ['CEP95', 'safe_transfer_from', { token_id: CLValue.newCLUInt256('5') }, ['5'], 1],
    ['CEP95', 'approve', { token_id: CLValue.newCLUInt256('5') }, ['5'], null],
    ['CEP95', 'set_approval_for_all', {}, [], null],
    ['CEP47', 'transfer_from', { token_ids: u256List('1', '2') }, ['1', '2'], 2],
    ['CEP47', 'approve', { token_ids: u256List('1', '2') }, ['1', '2'], null],
    ['CEP47', 'mint', { token_ids: u256List('1', '2') }, ['1', '2'], 2],
  ])('reads the %s %s token', (standard, entryPoint, args, ids, count) => {
    const action = run(standard, entryPoint, args);

    expect(action.nftTokenIds).toEqual(ids);
    expect(action.amountOfNFTs).toBe(count);
    expect(action.isTokenUnknown).toBe(false);
    expect(action.args).toEqual({});
  });

  it('reads CEP-47 mint token_ids wrapped in an Option', () => {
    const action = run('CEP47', 'mint', {
      recipient: accountKey(A),
      token_ids: CLValue.newCLOption(u256List('3')),
    });

    expect(action.nftTokenIds).toEqual(['3']);
    expect(action.amountOfNFTs).toBe(1);
    expect(action.isTokenUnknown).toBe(false);
  });

  it.each([
    ['without token_ids', {}],
    [
      'with token_ids None',
      { token_ids: CLValue.newCLOption(null, new CLTypeList(CLTypeUInt256)) },
    ],
  ])('counts token_metas for a CEP-47 mint %s', (_, tokenIdsArg) => {
    const action = run('CEP47', 'mint', {
      recipient: accountKey(A),
      ...tokenIdsArg,
      token_metas: CLValue.newCLList(CLTypeString, [
        CLValue.newCLString('{}'),
        CLValue.newCLString('{}'),
      ]),
    });

    expect(action.nftTokenIds).toEqual([]);
    expect(action.amountOfNFTs).toBe(2);
    expect(action.isTokenUnknown).toBe(false);
    expect(Object.keys(action.args)).toContain('token_metas');
  });

  it('shows an unknown token for a CEP-47 mint with neither token_ids nor token_metas', () => {
    const action = run('CEP47', 'mint', { recipient: accountKey(A) });

    expect(action.isTokenUnknown).toBe(true);
  });

  it.each([
    ['empty', ''],
    ['blank', '   '],
    ['over 256 characters', 'a'.repeat(257)],
    ['a bidi control', 'ab‮cd'],
    ['a line break', 'a\nb'],
  ])('shows an unknown token for a CEP-78 token_hash that is %s', (_, value) => {
    const action = run('CEP78', 'transfer', {
      ...parties,
      token_hash: CLValue.newCLString(value),
    });

    expect(action.isTokenUnknown).toBe(true);
    expect(action.nftTokenIds).toEqual([]);
    expect(Object.keys(action.args)).toContain('token_hash');
  });

  it('accepts a CEP-78 token_hash of 256 characters', () => {
    const value = 'a'.repeat(256);
    const action = run('CEP78', 'transfer', { ...parties, token_hash: CLValue.newCLString(value) });

    expect(action.nftTokenIds).toEqual([value]);
  });

  it.each([
    ['not a String', CLValue.newCLUint64(7)],
    ['empty', CLValue.newCLString('')],
  ])('shows an unknown token for a CEP-78 mint whose token_hash is %s', (_, tokenHash) => {
    const action = run('CEP78', 'mint', {
      token_owner: accountKey(A),
      token_meta_data: CLValue.newCLString('{}'),
      token_hash: tokenHash,
    });

    expect(action.isTokenUnknown).toBe(true);
    expect(action.amountOfNFTs).toBeNull();
    expect(Object.keys(action.args)).toContain('token_hash');
  });

  it('returns a fresh token id list for every unknown token', () => {
    const missing = { ...parties };
    run('CEP78', 'transfer', missing).nftTokenIds.push('leaked');

    expect(run('CEP78', 'transfer', missing).nftTokenIds).toEqual([]);
  });

  it('shows the token without a count for a CEP-47 update_token_meta', () => {
    const action = run('CEP47', 'update_token_meta', {
      token_id: CLValue.newCLUInt256('4'),
      token_meta: CLValue.newCLString('{}'),
    });

    expect(action.nftTokenIds).toEqual(['4']);
    expect(action.amountOfNFTs).toBeNull();
    expect(action.isTokenUnknown).toBe(false);
  });

  it('shows an unknown token for an entry point missing from the standard table', () => {
    const action = run('CEP95', 'burn', { token_id: CLValue.newCLUInt256('1') });

    expect(action.nftTokenIds).toEqual([]);
    expect(action.amountOfNFTs).toBeNull();
    expect(action.isTokenUnknown).toBe(true);
  });

  it('takes the collection from the called package and ignores the collection argument', () => {
    const collectionHash = 'ee'.repeat(32);
    const action = run('CEP78', 'transfer', {
      ...parties,
      token_hash: hash,
      collection: CLValue.newCLKey(Key.newKey(`hash-${collectionHash}`)),
    });

    expect(action.collectionHash).toBe(PACKAGE_HASH);
    expect(Object.keys(action.nftTokenUrlsMap)).toEqual(['abc']);
    expect(action.nftTokenUrlsMap.abc).toContain(`/contracts/${PACKAGE_HASH}/nfts/abc`);
    expect(Object.keys(action.args)).toContain('collection');
  });
});
