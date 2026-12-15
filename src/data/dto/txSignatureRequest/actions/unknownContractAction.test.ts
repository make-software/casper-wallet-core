import {
  Args,
  CLValue,
  ContractCallBuilder,
  Key,
  NativeBurnBuilder,
  PublicKey,
  Transaction,
  TransactionEntryPoint,
  TransactionEntryPointEnum,
  URef,
} from 'casper-js-sdk';

import { CSPR_COIN } from '../../../../domain';
import {
  formatTokenBalance,
  getDecimalTokenBalance,
  isTxSignatureRequestUnknownContractAction,
} from '../../../../utils';
import { buildNativeTx } from '../../../../__test-utils__/nativeTx';
import { getCsprFiatAmount } from '../../common';
import { getTxSignatureRequestAction } from '../TxSignatureRequestDto';

const SENDER = PublicKey.fromHex('01' + '11'.repeat(32));
const SOURCE = `uref-${'ee'.repeat(32)}-007`;
const RATE = '0.05';
const MOTES = '3000000000';

const burnTx = (source?: string) => {
  const builder = new NativeBurnBuilder()
    .from(SENDER)
    .amount(MOTES)
    .chainName('casper-test')
    .payment(2_500_000_000);

  return (source ? builder.source(URef.fromString(source)) : builder).build();
};

const unknownOf = (tx: Transaction) => {
  const action = getTxSignatureRequestAction(
    tx,
    RATE,
    'testnet',
    SENDER.toHex(),
    {},
    null,
    null,
    false,
  );

  if (!isTxSignatureRequestUnknownContractAction(action)) {
    throw new Error(`expected UNKNOWN, got ${action.type}`);
  }

  return action;
};

describe('native Burn and the native fallback', () => {
  it('shows a Burn from the main purse with its CSPR amount', () => {
    const action = unknownOf(burnTx());

    expect(action.entryPoint).toBe('Burn');
    expect(action.nativeEntryPoint).toBe('Burn');
    expect(action.contractName).toBe('');
    expect(action.namedKey).toBeNull();
    expect(action.burn).toEqual({
      amount: MOTES,
      decimalAmount: getDecimalTokenBalance(MOTES, CSPR_COIN.decimals),
      formattedDecimalAmount: formatTokenBalance(MOTES, CSPR_COIN.decimals),
      fiatAmount: getCsprFiatAmount(MOTES, RATE),
      decimals: CSPR_COIN.decimals,
      symbol: CSPR_COIN.symbol,
      sourcePurse: null,
    });
    expect(Object.keys(action.args)).toEqual(['amount']);
  });

  it('shows the source purse of a Burn', () => {
    const action = unknownOf(burnTx(SOURCE));

    expect(action.burn?.sourcePurse).toBe(SOURCE);
    expect(Object.keys(action.args).sort()).toEqual(['amount', 'source']);
  });

  it('builds no burn model when amount is missing', () => {
    const action = unknownOf(buildNativeTx(SENDER, TransactionEntryPointEnum.Burn, {}));

    expect(action.burn).toBeNull();
    expect(action.entryPoint).toBe('Burn');
    expect(action.args).toEqual({});
  });

  it('builds no burn model when amount is not U512', () => {
    const action = unknownOf(
      buildNativeTx(SENDER, TransactionEntryPointEnum.Burn, {
        amount: CLValue.newCLUint64(MOTES),
      }),
    );

    expect(action.burn).toBeNull();
    expect(action.args.amount).toBeDefined();
  });

  it('builds no burn model with an extra argument', () => {
    const action = unknownOf(
      buildNativeTx(SENDER, TransactionEntryPointEnum.Burn, {
        amount: CLValue.newCLUInt512(MOTES),
        note: CLValue.newCLString('x'),
      }),
    );

    expect(action.burn).toBeNull();
    expect(Object.keys(action.args).sort()).toEqual(['amount', 'note']);
  });

  it('builds no burn model when source is not a URef', () => {
    const action = unknownOf(
      buildNativeTx(SENDER, TransactionEntryPointEnum.Burn, {
        amount: CLValue.newCLUInt512(MOTES),
        source: CLValue.newCLKey(Key.newKey(`account-hash-${'aa'.repeat(32)}`)),
      }),
    );

    expect(action.burn).toBeNull();
  });

  it('names an unrecognised native entry point in the fallback', () => {
    const tx = buildNativeTx(SENDER, TransactionEntryPointEnum.ActivateBid, {
      validator: CLValue.newCLPublicKey(SENDER),
    });
    Object.assign(tx, {
      entryPoint: new TransactionEntryPoint('FutureEntryPoint' as TransactionEntryPointEnum),
    });
    const action = unknownOf(tx);

    expect(action.entryPoint).toBe('FutureEntryPoint');
    expect(action.nativeEntryPoint).toBe('FutureEntryPoint');
    expect(action.burn).toBeNull();
    expect(Object.keys(action.args)).toEqual(['validator']);
  });

  it('keeps the custom entry point of a contract call', () => {
    const tx = new ContractCallBuilder()
      .from(SENDER)
      .byHash('cd'.repeat(32))
      .entryPoint('transfer')
      .runtimeArgs(Args.fromMap({}))
      .payment(2_500_000_000)
      .chainName('casper-test')
      .build();
    const action = unknownOf(tx);

    expect(action.entryPoint).toBe('transfer');
    expect(action.nativeEntryPoint).toBeNull();
    expect(action.burn).toBeNull();
  });

  it('builds no burn model for a contract entry point named Burn', () => {
    const tx = new ContractCallBuilder()
      .from(SENDER)
      .byHash('cd'.repeat(32))
      .entryPoint('Burn')
      .runtimeArgs(Args.fromMap({ amount: CLValue.newCLUInt512(MOTES) }))
      .payment(2_500_000_000)
      .chainName('casper-test')
      .build();
    const action = unknownOf(tx);

    expect(action.entryPoint).toBe('Burn');
    expect(action.nativeEntryPoint).toBeNull();
    expect(action.burn).toBeNull();
  });
});
