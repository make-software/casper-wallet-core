import {
  Args,
  CLTypePublicKey,
  CLValue,
  ContractCallBuilder,
  Key,
  PublicKey,
  Transaction,
  TransactionEntryPointEnum as EntryPoint,
} from 'casper-js-sdk';

import { AuctionManagerContractInfo, type IAccountInfo } from '../../../../domain';
import {
  isTxSignatureRequestAuctionAction,
  isTxSignatureRequestUnknownContractAction,
} from '../../../../utils';
import {
  anyListArg,
  buildNativeTx,
  concatBytes,
  delegatorPublicKeyBytes,
  delegatorPurseBytes,
  listBytes,
  reservationBytes,
} from '../../../../__test-utils__/nativeTx';
import { getCsprFiatAmount } from '../../common';
import { getTxSignatureRequestAction } from '../TxSignatureRequestDto';

const SENDER = PublicKey.fromHex('01' + '11'.repeat(32));
const VALIDATOR_A = PublicKey.fromHex('01' + 'a1'.repeat(32));
const VALIDATOR_B = PublicKey.fromHex('01' + 'b2'.repeat(32));
const DELEGATOR = PublicKey.fromHex('01' + 'd4'.repeat(32));
const PURSE = 'e5'.repeat(32);
const AMOUNT = '2500000000';

const pk = (key: PublicKey) => CLValue.newCLPublicKey(key);
const motes = (value: string) => CLValue.newCLUInt512(value);
const delegateArgs = (overrides: Record<string, CLValue> = {}) => ({
  delegator: pk(SENDER),
  validator: pk(VALIDATOR_A),
  amount: motes(AMOUNT),
  ...overrides,
});
const twoReservations = () =>
  anyListArg(
    listBytes([
      reservationBytes(delegatorPublicKeyBytes(DELEGATOR.bytes()), VALIDATOR_A.bytes(), 10),
      reservationBytes(delegatorPurseBytes(PURSE), VALIDATOR_A.bytes(), 5),
    ]),
  );
const native = (entryPoint: EntryPoint, args: Record<string, CLValue>) =>
  buildNativeTx(SENDER, entryPoint, args);
const auctionContractCall = (entryPoint: string, args: Record<string, CLValue>) =>
  new ContractCallBuilder()
    .from(SENDER)
    .byHash(AuctionManagerContractInfo.testnet.contractHash)
    .entryPoint(entryPoint)
    .runtimeArgs(Args.fromMap(args))
    .payment(2_500_000_000)
    .chainName('casper-test')
    .build();

const actionOf = (tx: Transaction, accountInfoMap: Record<string, IAccountInfo> = {}) =>
  getTxSignatureRequestAction(
    tx,
    '0',
    'testnet',
    SENDER.toHex(),
    accountInfoMap,
    null,
    null,
    false,
  );

const auctionOf = (tx: Transaction, accountInfoMap: Record<string, IAccountInfo> = {}) => {
  const action = actionOf(tx, accountInfoMap);

  if (!isTxSignatureRequestAuctionAction(action)) {
    throw new Error(`expected AUCTION, got ${action.type}`);
  }

  return action;
};

const unknownOf = (tx: Transaction) => {
  const action = actionOf(tx);

  if (!isTxSignatureRequestUnknownContractAction(action)) {
    throw new Error(`expected UNKNOWN, got ${action.type}`);
  }

  return action;
};

const argNames = (args: Record<string, unknown>) => Object.keys(args).sort();

describe('getTxSignatureRequestAuctionAction — per entry point', () => {
  it('reads the validator of delegate', () => {
    const action = auctionOf(native(EntryPoint.Delegate, delegateArgs()));

    expect(action.entryPoint).toBe('Delegate');
    expect(action.fromValidator).toBeNull();
    expect(action.toValidator).toBe(VALIDATOR_A.toHex());
    expect(action.amount).toBe(AMOUNT);
    expect(argNames(action.args)).toEqual(['delegator']);
    expect(action.reservations).toBeNull();
  });

  it('reads validator, not new_validator, of delegate', () => {
    const action = auctionOf(
      native(EntryPoint.Delegate, delegateArgs({ new_validator: pk(VALIDATOR_B) })),
    );

    expect(action.toValidator).toBe(VALIDATOR_A.toHex());
    expect(argNames(action.args)).toEqual(['delegator', 'new_validator']);
  });

  it('reads the validator of undelegate and sends to the sender', () => {
    const action = auctionOf(native(EntryPoint.Undelegate, delegateArgs()));

    expect(action.fromValidator).toBe(VALIDATOR_A.toHex());
    expect(action.toValidator).toBe(SENDER.toHex());
    expect(argNames(action.args)).toEqual(['delegator']);
  });

  it('reads both validators of redelegate', () => {
    const action = auctionOf(
      native(EntryPoint.Redelegate, delegateArgs({ new_validator: pk(VALIDATOR_B) })),
    );

    expect(action.fromValidator).toBe(VALIDATOR_A.toHex());
    expect(action.toValidator).toBe(VALIDATOR_B.toHex());
    expect(argNames(action.args)).toEqual(['delegator']);
  });

  it('reads the bidder of add_bid and lists its bid settings', () => {
    const action = auctionOf(
      native(EntryPoint.AddBid, {
        public_key: pk(VALIDATOR_A),
        amount: motes(AMOUNT),
        delegation_rate: CLValue.newCLUint8(10),
        minimum_delegation_amount: CLValue.newCLUint64('500000000000'),
      }),
    );

    expect(action.fromValidator).toBeNull();
    expect(action.toValidator).toBe(VALIDATOR_A.toHex());
    expect(action.amount).toBe(AMOUNT);
    expect(argNames(action.args)).toEqual(['delegation_rate', 'minimum_delegation_amount']);
  });

  it('reads the bidder of withdraw_bid', () => {
    const action = auctionOf(
      native(EntryPoint.WithdrawBid, { public_key: pk(VALIDATOR_A), amount: motes(AMOUNT) }),
    );

    expect(action.toValidator).toBe(VALIDATOR_A.toHex());
    expect(action.amount).toBe(AMOUNT);
    expect(action.args).toEqual({});
  });

  it('reads the validator of activate_bid', () => {
    const action = auctionOf(native(EntryPoint.ActivateBid, { validator: pk(VALIDATOR_A) }));

    expect(action.toValidator).toBe(VALIDATOR_A.toHex());
    expect(action).toMatchObject({
      amount: '0',
      decimalAmount: '0',
      formattedDecimalAmount: '0',
      fiatAmount: '',
      isAmountUnknown: false,
      decimals: 9,
      symbol: 'CSPR',
    });
    expect(action.args).toEqual({});
  });

  it('marks a delegate amount as known and scales it as CSPR', () => {
    const action = auctionOf(native(EntryPoint.Delegate, delegateArgs()));

    expect(action).toMatchObject({
      amount: AMOUNT,
      decimalAmount: '2.5',
      formattedDecimalAmount: '2.5',
      isAmountUnknown: false,
    });
  });

  it('shows the fiat value of a delegate amount', () => {
    const action = getTxSignatureRequestAction(
      native(EntryPoint.Delegate, delegateArgs()),
      '0.05',
      'testnet',
      SENDER.toHex(),
      {},
      null,
      null,
      false,
    );

    if (!isTxSignatureRequestAuctionAction(action)) {
      throw new Error(`expected AUCTION, got ${action.type}`);
    }
    expect(action.fiatAmount).toBe(getCsprFiatAmount(AMOUNT, '0.05'));
    expect(action.fiatAmount).not.toBe('');
  });

  it('shows a known zero and no fiat for an entry point that moves no CSPR, even with a rate', () => {
    const tx = auctionContractCall('change_bid_public_key', {
      public_key: pk(VALIDATOR_A),
      new_public_key: pk(VALIDATOR_B),
    });
    const action = getTxSignatureRequestAction(
      tx,
      '0.05',
      'testnet',
      SENDER.toHex(),
      {},
      null,
      null,
      false,
    );

    if (!isTxSignatureRequestAuctionAction(action)) {
      throw new Error(`expected AUCTION, got ${action.type}`);
    }
    expect(action).toMatchObject({
      amount: '0',
      fiatAmount: '',
      isAmountUnknown: false,
    });
  });

  it('shows the old and new key of change_bid_public_key', () => {
    const action = auctionOf(
      native(EntryPoint.ChangeBidPublicKey, {
        public_key: pk(VALIDATOR_A),
        new_public_key: pk(VALIDATOR_B),
      }),
    );

    expect(action.fromValidator).toBe(VALIDATOR_A.toHex());
    expect(action.toValidator).toBe(VALIDATOR_B.toHex());
    expect(action.args).toEqual({});
  });

  it('lists the reservations of add_reservations', () => {
    const action = auctionOf(
      native(EntryPoint.AddReservations, { reservations: twoReservations() }),
    );

    expect(action.reservations).toEqual([
      {
        delegatorKind: 'publicKey',
        delegator: DELEGATOR.toHex(),
        delegatorAccountInfo: null,
        validator: VALIDATOR_A.toHex(),
        validatorAccountInfo: null,
        delegationRate: 10,
      },
      {
        delegatorKind: 'purse',
        delegator: PURSE,
        delegatorAccountInfo: null,
        validator: VALIDATOR_A.toHex(),
        validatorAccountInfo: null,
        delegationRate: 5,
      },
    ]);
    expect(action.fromValidator).toBeNull();
    expect(action.toValidator).toBeNull();
    expect(action.args).toEqual({});
  });

  it('lists the delegators of cancel_reservations under its validator', () => {
    const action = auctionOf(
      native(EntryPoint.CancelReservations, {
        validator: pk(VALIDATOR_A),
        delegators: anyListArg(
          listBytes([delegatorPublicKeyBytes(DELEGATOR.bytes()), delegatorPurseBytes(PURSE)]),
        ),
      }),
    );

    expect(action.toValidator).toBe(VALIDATOR_A.toHex());
    expect(
      action.reservations?.map(row => [
        row.delegatorKind,
        row.delegator,
        row.validator,
        row.delegationRate,
      ]),
    ).toEqual([
      ['publicKey', DELEGATOR.toHex(), VALIDATOR_A.toHex(), null],
      ['purse', PURSE, VALIDATOR_A.toHex(), null],
    ]);
    expect(action.args).toEqual({});
  });

  it('attaches account info to a reservation delegator', () => {
    const info = { name: 'Delegator' } as unknown as IAccountInfo;
    const action = auctionOf(
      native(EntryPoint.AddReservations, { reservations: twoReservations() }),
      {
        [DELEGATOR.accountHash().toHex()]: info,
      },
    );

    expect(action.reservations?.[0].delegatorAccountInfo).toBe(info);
  });

  it('attaches account info to the validator of every reservation row', () => {
    const info = { name: 'Validator' } as unknown as IAccountInfo;
    const accountInfoMap = { [VALIDATOR_A.accountHash().toHex()]: info };
    const added = auctionOf(
      native(EntryPoint.AddReservations, { reservations: twoReservations() }),
      accountInfoMap,
    );
    const cancelled = auctionOf(
      native(EntryPoint.CancelReservations, {
        validator: pk(VALIDATOR_A),
        delegators: anyListArg(listBytes([delegatorPurseBytes(PURSE)])),
      }),
      accountInfoMap,
    );

    expect(added.reservations?.map(row => row.validatorAccountInfo)).toEqual([info, info]);
    expect(cancelled.reservations?.map(row => row.validatorAccountInfo)).toEqual([info]);
  });

  it('names the entry point of a contract call to the auction by hash', () => {
    const action = auctionOf(auctionContractCall('delegate', delegateArgs()));

    expect(action.entryPoint).toBe('delegate');
    expect(action.toValidator).toBe(VALIDATOR_A.toHex());
  });
});

describe('getTxSignatureRequestAuctionAction — fallback to UNKNOWN', () => {
  it('shows a delegate without validator as UNKNOWN with every argument', () => {
    const action = unknownOf(
      native(EntryPoint.Delegate, { delegator: pk(SENDER), amount: motes(AMOUNT) }),
    );

    expect(action.entryPoint).toBe('Delegate');
    expect(action.contractName).toBe('');
    expect(argNames(action.args)).toEqual(['amount', 'delegator']);
  });

  it('shows a delegate whose validator is not a public key as UNKNOWN', () => {
    unknownOf(
      native(
        EntryPoint.Delegate,
        delegateArgs({
          validator: CLValue.newCLKey(Key.newKey(`account-hash-${'a1'.repeat(32)}`)),
        }),
      ),
    );
  });

  it('shows a delegate whose amount is not U512 as UNKNOWN', () => {
    unknownOf(native(EntryPoint.Delegate, delegateArgs({ amount: CLValue.newCLUint64(AMOUNT) })));
  });

  it('shows an add_bid with a mistyped optional argument as UNKNOWN', () => {
    unknownOf(
      native(EntryPoint.AddBid, {
        public_key: pk(VALIDATOR_A),
        amount: motes(AMOUNT),
        delegation_rate: CLValue.newCLUint8(10),
        minimum_delegation_amount: motes('500000000000'),
      }),
    );
  });

  it('shows undecodable reservations as UNKNOWN', () => {
    const bytes = concatBytes(
      listBytes([reservationBytes(delegatorPurseBytes(PURSE), VALIDATOR_A.bytes(), 5)]),
      Uint8Array.of(0),
    );
    const action = unknownOf(
      native(EntryPoint.AddReservations, { reservations: anyListArg(bytes) }),
    );

    expect(argNames(action.args)).toEqual(['reservations']);
  });

  it('shows an empty reservations list as UNKNOWN', () => {
    const action = unknownOf(
      native(EntryPoint.AddReservations, { reservations: anyListArg(listBytes([])) }),
    );

    expect(argNames(action.args)).toEqual(['reservations']);
  });

  it('shows an empty cancel_reservations delegators list as UNKNOWN', () => {
    const action = unknownOf(
      native(EntryPoint.CancelReservations, {
        validator: pk(VALIDATOR_A),
        delegators: anyListArg(listBytes([])),
      }),
    );

    expect(argNames(action.args)).toEqual(['delegators', 'validator']);
  });

  it('shows undecodable cancel_reservations delegators as UNKNOWN', () => {
    const bytes = concatBytes(listBytes([delegatorPurseBytes(PURSE)]), Uint8Array.of(0));
    const action = unknownOf(
      native(EntryPoint.CancelReservations, {
        validator: pk(VALIDATOR_A),
        delegators: anyListArg(bytes),
      }),
    );

    expect(argNames(action.args)).toEqual(['delegators', 'validator']);
  });

  it('shows cancel_reservations with an unknown delegator kind as UNKNOWN', () => {
    unknownOf(
      native(EntryPoint.CancelReservations, {
        validator: pk(VALIDATOR_A),
        delegators: anyListArg(listBytes([Uint8Array.of(2)])),
      }),
    );
  });

  it('shows reservations that are not List(Any) as UNKNOWN', () => {
    unknownOf(
      native(EntryPoint.AddReservations, {
        reservations: CLValue.newCLList(CLTypePublicKey, [pk(DELEGATOR)]),
      }),
    );
  });

  it('shows an auction entry point outside the table as UNKNOWN', () => {
    const action = unknownOf(auctionContractCall('distribute', {}));

    expect(action.contractHash).toBe(AuctionManagerContractInfo.testnet.contractHash);
    expect(action.entryPoint).toBe('distribute');
  });

  it('does not match an entry point named after an object prototype key', () => {
    unknownOf(auctionContractCall('constructor', {}));
  });
});
