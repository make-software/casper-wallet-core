import { Args, CLValue, ContractCallBuilder, PublicKey, Transaction } from 'casper-js-sdk';

import {
  AssociatedKeysContractInfo,
  AuctionManagerContractInfo,
  type IContractPackage,
} from '../../../domain';
import {
  isTxSignatureRequestAssociatedKeysAction,
  isTxSignatureRequestAuctionAction,
  isTxSignatureRequestUnknownContractAction,
} from '../../../utils';
import { getTxSignatureRequestAction } from './TxSignatureRequestDto';

const SENDER = PublicKey.fromHex('01' + '11'.repeat(32));
const VALIDATOR = PublicKey.fromHex('01' + 'a1'.repeat(32));
const DELEGATE_ARGS = {
  delegator: CLValue.newCLPublicKey(SENDER),
  validator: CLValue.newCLPublicKey(VALIDATOR),
  amount: CLValue.newCLUInt512('2500000000'),
};

const call = (
  target: (builder: ContractCallBuilder) => ContractCallBuilder,
  entryPoint = 'delegate',
  args: Record<string, CLValue> = DELEGATE_ARGS,
): Transaction =>
  target(new ContractCallBuilder())
    .entryPoint(entryPoint)
    .from(SENDER)
    .chainName('casper-test')
    .payment(2_500_000_000)
    .runtimeArgs(Args.fromMap(args))
    .build();

const actionFor = (tx: Transaction, contractPackage: IContractPackage | null = null) =>
  getTxSignatureRequestAction(tx, '0', 'testnet', SENDER.toHex(), {}, contractPackage, null, false);

const unknownFor = (tx: Transaction, contractPackage: IContractPackage | null = null) => {
  const action = actionFor(tx, contractPackage);

  if (!isTxSignatureRequestUnknownContractAction(action)) {
    throw new Error(`expected UNKNOWN, got ${action.type}`);
  }

  return action;
};

describe('getTxSignatureRequestAction — system contracts by hash only', () => {
  it('classifies an Auction call by contract hash', () => {
    const tx = call(b => b.byHash(AuctionManagerContractInfo.testnet.contractHash));

    expect(isTxSignatureRequestAuctionAction(actionFor(tx))).toBe(true);
  });

  it('classifies an Auction call by package hash', () => {
    const tx = call(b => b.byPackageHash(AuctionManagerContractInfo.testnet.contractPackageHash));

    expect(isTxSignatureRequestAuctionAction(actionFor(tx))).toBe(true);
  });

  it('shows an Auction call by name as UNKNOWN with the named key', () => {
    const action = unknownFor(call(b => b.byName('Auction')));

    expect(action.namedKey).toBe('Auction');
    expect(action.contractName).toBe('named key: Auction');
    expect(action.entryPoint).toBe('delegate');
    expect(Object.keys(action.args).sort()).toEqual(['amount', 'delegator', 'validator']);
    expect(action.contractHash).toBeNull();
    expect(action.contractPackageHash).toBeNull();
  });

  it('shows an Auction call by package name as UNKNOWN with the named key', () => {
    const action = unknownFor(call(b => b.byPackageName('Auction')));

    expect(action.namedKey).toBe('Auction');
    expect(action.contractName).toBe('named key: Auction');
  });

  it('shows an Associated Key Manager call by name as UNKNOWN', () => {
    const action = unknownFor(
      call(b => b.byName('Associated Key Manager'), 'set_associated_keys', {}),
    );

    expect(action.namedKey).toBe('Associated Key Manager');
  });

  it('classifies an Associated Key Manager call by package hash', () => {
    const tx = call(
      b => b.byPackageHash(AssociatedKeysContractInfo.testnet.contractPackageHash),
      'set_associated_keys',
      {},
    );

    expect(isTxSignatureRequestAssociatedKeysAction(actionFor(tx))).toBe(true);
  });

  it('shows a CSPR.market call by name as UNKNOWN', () => {
    const action = unknownFor(call(b => b.byName('CSPR.market'), 'list_token', {}));

    expect(action.namedKey).toBe('CSPR.market');
  });

  it('labels a by-name call with the named key even when an API package is given', () => {
    const contractPackage = {
      id: 'ab'.repeat(32),
      contractPackageHash: 'ab'.repeat(32),
      name: 'Real Token',
      symbol: 'TKN',
      decimals: 2,
      hasDecimals: true,
      iconUrl: null,
      latestVersionContractTypeId: 2,
    };
    const action = unknownFor(
      call(b => b.byName('Token'), 'transfer', {}),
      contractPackage,
    );

    expect(action.contractName).toBe('named key: Token');
  });

  it('leaves namedKey null for a call by hash', () => {
    const action = unknownFor(call(b => b.byHash('cd'.repeat(32)), 'transfer', {}));

    expect(action.namedKey).toBeNull();
    expect(action.contractName).toBe('');
  });
});
