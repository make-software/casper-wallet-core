import {
  Args,
  CLValue,
  ContractCallBuilder,
  Key,
  KeyAlgorithm,
  PrivateKey,
  Transaction,
} from 'casper-js-sdk';
import { getTxSignatureRequestCep18Action } from './cep18Action';
import type { IAccountInfo, IContractPackage } from '../../../../domain';

const PACKAGE_HASH = '7fd113f60890c8ea77daf90880852f544b618c62315bcfd2dd93304c389fa19d';
const A = 'aa'.repeat(32);
const B = 'bb'.repeat(32);
const C = 'cc'.repeat(32);

const accountKey = (hash: string) => CLValue.newCLKey(Key.newKey(`account-hash-${hash}`));

const buildTx = (entryPoint: string, args: Record<string, CLValue>): Transaction =>
  new ContractCallBuilder()
    .byPackageHash(PACKAGE_HASH)
    .entryPoint(entryPoint)
    .from(PrivateKey.generate(KeyAlgorithm.ED25519).publicKey)
    .chainName('casper-test')
    .payment(2_500_000_000)
    .runtimeArgs(Args.fromMap({ ...args, amount: CLValue.newCLUInt256('1000') }))
    .build();

const contractPackage: IContractPackage = {
  id: PACKAGE_HASH,
  contractPackageHash: PACKAGE_HASH,
  name: 'MockUSD',
  symbol: 'MUSD',
  decimals: 2,
  hasDecimals: true,
  iconUrl: null,
  latestVersionContractTypeId: 2,
};

const run = (entryPoint: string, args: Record<string, CLValue>, map = {}) =>
  getTxSignatureRequestCep18Action(buildTx(entryPoint, args), map, contractPackage);

describe('getTxSignatureRequestCep18Action — counterparty', () => {
  it('shows the recipient for transfer and omits recipient and amount from args', () => {
    const action = run('transfer', { recipient: accountKey(A) });

    expect(action.recipientKey).toBe(A);
    expect(action.recipientKeyType).toBe('accountHash');
    expect(action.ownerKey).toBeNull();
    expect(action.args).toEqual({});
  });

  it('lists decoy owner and spender for transfer', () => {
    const action = run('transfer', {
      recipient: accountKey(A),
      owner: accountKey(B),
      spender: accountKey(C),
    });

    expect(action.recipientKey).toBe(A);
    expect(action.ownerKey).toBeNull();
    expect(Object.keys(action.args).sort()).toEqual(['owner', 'spender']);
  });

  it('shows owner and recipient for transfer_from', () => {
    const action = run('transfer_from', { owner: accountKey(B), recipient: accountKey(A) });

    expect(action.recipientKey).toBe(A);
    expect(action.ownerKey).toBe(B);
    expect(action.ownerKeyType).toBe('accountHash');
    expect(action.args).toEqual({});
  });

  it('shows owner and recipient for transfer_from and lists a decoy spender', () => {
    const action = run('transfer_from', {
      owner: accountKey(B),
      recipient: accountKey(A),
      spender: accountKey(C),
    });

    expect(action.recipientKey).toBe(A);
    expect(action.ownerKey).toBe(B);
    expect(action.ownerKeyType).toBe('accountHash');
    expect(Object.keys(action.args)).toEqual(['spender']);
  });

  it('shows the spender, not a decoy recipient, for approve', () => {
    const action = run('approve', { spender: accountKey(C), recipient: accountKey(A) });

    expect(action.recipientKey).toBe(C);
    expect(action.recipientKeyType).toBe('accountHash');
    expect(action.ownerKey).toBeNull();
    expect(Object.keys(action.args)).toEqual(['recipient']);
  });

  it('shows the spender for increase_allowance', () => {
    const action = run('increase_allowance', { spender: accountKey(C) });

    expect(action.recipientKey).toBe(C);
  });

  it('shows the spender for decrease_allowance and lists a decoy owner', () => {
    const action = run('decrease_allowance', { spender: accountKey(C), owner: accountKey(B) });

    expect(action.recipientKey).toBe(C);
    expect(action.ownerKey).toBeNull();
    expect(Object.keys(action.args)).toEqual(['owner']);
  });

  it('shows the owner argument as the recipient for mint', () => {
    const action = run('mint', { owner: accountKey(B) });

    expect(action.recipientKey).toBe(B);
    expect(action.ownerKey).toBeNull();
  });

  it('shows the owner as both recipient and owner for burn', () => {
    const accountInfo = { publicKey: '', name: 'Bob' } as unknown as IAccountInfo;
    const action = run('burn', { owner: accountKey(B) }, { [B]: accountInfo });

    expect(action.recipientKey).toBe(B);
    expect(action.recipientKeyType).toBe('accountHash');
    expect(action.recipientAccountInfo).toBe(accountInfo);
    expect(action.ownerKey).toBe(B);
    expect(action.args).toEqual({});
  });

  it('shows no party for a CEP-18 entry point without a party table row', () => {
    const action = run('init', { recipient: accountKey(A) });

    expect(action.recipientKey).toBe('');
    expect(action.ownerKey).toBeNull();
    expect(Object.keys(action.args)).toEqual(['recipient']);
  });

  it('lists a decoy party as an account link enriched from accountInfoMap', () => {
    const accountInfo = { publicKey: '', name: 'Carol' } as unknown as IAccountInfo;
    const action = run(
      'transfer',
      { recipient: accountKey(A), spender: accountKey(C) },
      { [C]: accountInfo },
    );

    expect(action.args.spender).toMatchObject({ type: 'accountLink', value: C, accountInfo });
  });

  it('matches the entry point case-insensitively', () => {
    const action = run('Transfer', { recipient: accountKey(A) });

    expect(action.recipientKey).toBe(A);
    expect(action.args).toEqual({});
  });

  it('does not throw when the counterparty is missing', () => {
    const action = run('approve', {});

    expect(action.recipientKey).toBe('');
    expect(action.recipientKeyType).toBe('accountHash');
  });

  it('keeps a non-Key counterparty argument in args', () => {
    const action = run('transfer', { recipient: CLValue.newCLString(A) });

    expect(action.recipientKey).toBe('');
    expect(Object.keys(action.args)).toEqual(['recipient']);
  });

  it('enriches the owner from accountInfoMap and keeps the transaction key', () => {
    const accountInfo = { publicKey: '01aa', name: 'Bob' } as unknown as IAccountInfo;
    const action = run(
      'transfer_from',
      { owner: accountKey(B), recipient: accountKey(A) },
      { [B]: accountInfo },
    );

    expect(action.ownerAccountInfo).toBe(accountInfo);
    expect(action.ownerKey).toBe(B);
    expect(action.ownerKeyType).toBe('accountHash');
  });

  it('returns null account info for parties missing from accountInfoMap', () => {
    const action = run('transfer_from', { owner: accountKey(B), recipient: accountKey(A) });

    expect(action.ownerAccountInfo).toBeNull();
    expect(action.recipientAccountInfo).toBeNull();
  });
});

describe('getTxSignatureRequestCep18Action — decimals', () => {
  const withPackage = (override: Partial<IContractPackage> | null) =>
    getTxSignatureRequestCep18Action(
      buildTx('transfer', { recipient: accountKey(A) }),
      {},
      override === null ? null : { ...contractPackage, ...override },
    );

  const expectRaw = (action: ReturnType<typeof withPackage>) => {
    expect(action.decimals).toBe(0);
    expect(action.decimalAmount).toBe('1000');
    expect(action.formattedDecimalAmount).toBe('1,000');
    expect(action.symbol).toBe('');
    expect(action.amount).toBe('1000');
    expect(action.hasTrustedDecimals).toBe(false);
  };

  it('applies trusted decimals and symbol', () => {
    const action = withPackage({});

    expect(action.hasTrustedDecimals).toBe(true);
    expect(action.decimals).toBe(2);
    expect(action.decimalAmount).toBe('10');
    expect(action.symbol).toBe('MUSD');
  });

  it('applies decimals at the upper bound of 18', () => {
    const action = withPackage({ decimals: 18 });

    expect(action.decimals).toBe(18);
    expect(action.symbol).toBe('MUSD');
  });

  it('applies zero decimals when flagged as known', () => {
    const action = withPackage({ decimals: 0, hasDecimals: true });

    expect(action.hasTrustedDecimals).toBe(true);
    expect(action.decimals).toBe(0);
    expect(action.decimalAmount).toBe('1000');
    expect(action.symbol).toBe('MUSD');
  });

  it('shows the raw amount without a symbol when decimals exceed 18', () => {
    expectRaw(withPackage({ decimals: 19 }));
  });

  it('shows the raw amount without a symbol for huge decimals', () => {
    expectRaw(withPackage({ decimals: 255 }));
  });

  it('shows the raw amount without a symbol for non-integer decimals', () => {
    expectRaw(withPackage({ decimals: 2.5, hasDecimals: undefined }));
  });

  it('shows the raw amount without a symbol for negative decimals', () => {
    expectRaw(withPackage({ decimals: -1, hasDecimals: undefined }));
  });

  it('shows the raw amount without a symbol when decimals are flagged unknown', () => {
    expectRaw(withPackage({ decimals: 0, hasDecimals: false }));
  });

  it('shows the raw amount without a symbol when there is no contract package', () => {
    expectRaw(withPackage(null));
  });
});
