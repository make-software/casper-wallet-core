import {
  Args,
  CLValue,
  ContractCallBuilder,
  ContractHash,
  Deploy,
  DeployHeader,
  ExecutableDeployItem,
  FixedMode,
  Hash,
  NativeDelegateBuilder,
  NativeTransferBuilder,
  PaymentLimitedMode,
  PrepaidMode,
  PricingMode,
  PublicKey,
  StoredContractByHash,
  Transaction,
  TransactionV1,
  TransactionV1Payload,
  TransferDeployItem,
} from 'casper-js-sdk';

import { getCsprFiatAmount } from '../common';
import { getTxSignatureRequestPayment } from './payment';

const SENDER = PublicKey.fromHex('01' + '11'.repeat(32));
const SESSION_WASM = new Uint8Array([0, 97, 115, 109]);

const v1With = (pricingMode: PricingMode): Transaction => {
  const base = new ContractCallBuilder()
    .byPackageHash('cc'.repeat(32))
    .entryPoint('approve')
    .from(SENDER)
    .chainName('casper-test')
    .payment(1)
    .runtimeArgs(Args.fromMap({}))
    .build();
  const payload = TransactionV1Payload.build({
    initiatorAddr: base.initiatorAddr,
    args: base.args,
    ttl: base.ttl,
    entryPoint: base.entryPoint,
    pricingMode,
    timestamp: base.timestamp,
    transactionTarget: base.target,
    scheduling: base.scheduling,
    chainName: 'casper-test',
  });

  return Transaction.fromTransactionV1(TransactionV1.makeTransactionV1(payload));
};

const limited = (paymentAmount: number, gasPriceTolerance: number, standardPayment: boolean) => {
  const mode = new PaymentLimitedMode();
  mode.paymentAmount = paymentAmount;
  mode.gasPriceTolerance = gasPriceTolerance;
  mode.standardPayment = standardPayment;
  const pricingMode = new PricingMode();
  pricingMode.paymentLimited = mode;
  return pricingMode;
};

const fixed = (gasPriceTolerance: number, additionalComputationFactor: number) => {
  const mode = new FixedMode();
  mode.gasPriceTolerance = gasPriceTolerance;
  mode.additionalComputationFactor = additionalComputationFactor;
  const pricingMode = new PricingMode();
  pricingMode.fixed = mode;
  return pricingMode;
};

const prepaid = (receiptHex: string) => {
  const mode = new PrepaidMode();
  mode.receipt = Hash.fromHex(receiptHex);
  const pricingMode = new PricingMode();
  pricingMode.prepaid = mode;
  return pricingMode;
};

const deployWith = (
  payment: ExecutableDeployItem,
  gasPrice = 1,
  session = ExecutableDeployItem.newModuleBytes(SESSION_WASM, Args.fromMap({})),
): Transaction => {
  const header = DeployHeader.default();
  header.account = SENDER;
  header.chainName = 'casper-test';
  header.gasPrice = gasPrice;

  return Transaction.fromDeploy(Deploy.makeDeploy(header, payment, session));
};

describe('getTxSignatureRequestPayment — TransactionV1', () => {
  it('reads a PaymentLimited amount with its fiat value and gas price tolerance', () => {
    const tx = v1With(limited(2_500_000_000, 2, true));

    expect(getTxSignatureRequestPayment(tx, '0.05')).toEqual({
      kind: 'amount',
      amount: '2500000000',
      decimalAmount: '2.5',
      formattedDecimalAmount: '2.5',
      fiatAmount: getCsprFiatAmount('2500000000', '0.05'),
      decimals: 9,
      symbol: 'CSPR',
      gasPriceTolerance: 2,
      maxAmount: '5000000000',
      maxDecimalAmount: '5',
      formattedMaxDecimalAmount: '5',
      maxFiatAmount: getCsprFiatAmount('5000000000', '0.05'),
    });
  });

  it('shows a PaymentLimited amount of 0 as a known 0', () => {
    expect(getTxSignatureRequestPayment(v1With(limited(0, 1, true)), '0.05')).toMatchObject({
      kind: 'amount',
      amount: '0',
      formattedDecimalAmount: '0',
      fiatAmount: getCsprFiatAmount('0', '0.05'),
      maxAmount: '0',
    });
  });

  it.each([
    ['Fixed', { Fixed: { gas_price_tolerance: 1, additional_computation_factor: 0 } }],
    ['Prepaid', { Prepaid: { receipt: 'ab'.repeat(32) } }],
  ])('shows a pricing mode with PaymentLimited and %s set as unknown', (_, extraVariant) => {
    const json = new NativeTransferBuilder()
      .from(SENDER)
      .target(SENDER)
      .amount('2500000000')
      .chainName('casper-test')
      .payment(500_000_000_000_000, 1)
      .build()
      .toJSON() as { payload: { pricing_mode: Record<string, unknown> } };
    Object.assign(json.payload.pricing_mode, extraVariant);

    expect(getTxSignatureRequestPayment(Transaction.fromJSON(json), '0.05')).toEqual({
      kind: 'unknown',
      reason: 'unreadableAmount',
    });
  });

  it('gives an empty fiat amount without a fiat rate', () => {
    const tx = v1With(limited(2_500_000_000, 1, true));

    const payment = getTxSignatureRequestPayment(tx, '0');

    expect(payment.kind).toBe('amount');
    expect(payment.kind === 'amount' && payment.fiatAmount).toBe('');
  });

  it('shows a PaymentLimited transaction with standard_payment false as custom payment', () => {
    expect(getTxSignatureRequestPayment(v1With(limited(3_000_000_000, 1, false)), '0')).toEqual({
      kind: 'unknown',
      reason: 'customPayment',
    });
  });

  it('shows an amount above the safe integer range as unknown', () => {
    const tx = v1With(limited(1, 1, true));
    tx.pricingMode.paymentLimited!.paymentAmount = Number.MAX_SAFE_INTEGER + 2;

    expect(getTxSignatureRequestPayment(tx, '0.05')).toEqual({
      kind: 'unknown',
      reason: 'unreadableAmount',
    });
  });

  it.each(['0.05', '0'])('shows Fixed pricing without an amount (rate %s)', rate => {
    expect(getTxSignatureRequestPayment(v1With(fixed(3, 1)), rate)).toEqual({
      kind: 'fixed',
      gasPriceTolerance: 3,
      additionalComputationFactor: 1,
    });
  });

  it('shows Prepaid pricing with its receipt', () => {
    expect(getTxSignatureRequestPayment(v1With(prepaid('ab'.repeat(32))), '0.05')).toEqual({
      kind: 'prepaid',
      receipt: 'ab'.repeat(32),
    });
  });

  it('shows a pricing mode with no variant as unknown', () => {
    const tx = v1With(limited(1, 1, true));
    tx.pricingMode = new PricingMode();

    expect(getTxSignatureRequestPayment(tx, '0.05')).toEqual({
      kind: 'unknown',
      reason: 'unreadableAmount',
    });
  });
});

describe('getTxSignatureRequestPayment — native transfer', () => {
  it('charges a TransactionV1 native transfer the network transfer cost, not its stated payment', () => {
    const tx = new NativeTransferBuilder()
      .from(SENDER)
      .target(SENDER)
      .amount('2500000000')
      .chainName('casper-test')
      .payment(1, 3)
      .build();

    expect(getTxSignatureRequestPayment(tx, '0')).toMatchObject({
      kind: 'amount',
      amount: '100000000',
      gasPriceTolerance: 3,
      maxAmount: '300000000',
    });
  });

  it('shows a TransactionV1 native transfer with standard_payment false as custom payment', () => {
    const tx = new NativeTransferBuilder()
      .from(SENDER)
      .target(SENDER)
      .amount('2500000000')
      .chainName('casper-test')
      .payment(100_000_000, 1)
      .build();
    tx.pricingMode.paymentLimited!.standardPayment = false;

    expect(getTxSignatureRequestPayment(tx, '0')).toEqual({
      kind: 'unknown',
      reason: 'customPayment',
    });
  });

  it('charges a Deploy transfer the network transfer cost, not its payment amount', () => {
    const transfer = new ExecutableDeployItem();
    transfer.transfer = TransferDeployItem.newTransfer('2500000000', SENDER, undefined, 1);

    const payment = getTxSignatureRequestPayment(
      deployWith(ExecutableDeployItem.standardPayment('7'), 2, transfer),
      '0',
    );

    expect(payment).toMatchObject({ kind: 'amount', amount: '100000000', maxAmount: '200000000' });
  });

  it('keeps the stated payment of a native call that is not a transfer', () => {
    const tx = new NativeDelegateBuilder()
      .from(SENDER)
      .validator(SENDER)
      .amount('500000000000')
      .chainName('casper-test')
      .payment(2_500_000_000)
      .build();

    expect(getTxSignatureRequestPayment(tx, '0')).toMatchObject({
      kind: 'amount',
      amount: '2500000000',
    });
  });

  it('shows a Deploy transfer with custom payment as unknown', () => {
    const transfer = new ExecutableDeployItem();
    transfer.transfer = TransferDeployItem.newTransfer('2500000000', SENDER, undefined, 1);
    const payment = ExecutableDeployItem.newModuleBytes(
      SESSION_WASM,
      Args.fromMap({ amount: CLValue.newCLUInt512('7000000000') }),
    );

    expect(getTxSignatureRequestPayment(deployWith(payment, 1, transfer), '0')).toEqual({
      kind: 'unknown',
      reason: 'customPayment',
    });
  });

  it('shows a Deploy whose session JSON adds a Transfer to signed wasm as unknown', () => {
    const transfer = new ExecutableDeployItem();
    transfer.transfer = TransferDeployItem.newTransfer('2500000000', SENDER, undefined, 1);
    const wasmDeploy = deployWith(
      ExecutableDeployItem.standardPayment('1000000000000'),
    ).getDeploy()!;
    const json = Deploy.toJSON(wasmDeploy) as { session: Record<string, unknown> };
    json.session.Transfer = (
      Deploy.toJSON(Deploy.makeDeploy(wasmDeploy.header, wasmDeploy.payment, transfer)) as {
        session: Record<string, unknown>;
      }
    ).session.Transfer;

    expect(getTxSignatureRequestPayment(Transaction.fromJSON(json), '0')).toEqual({
      kind: 'unknown',
      reason: 'unreadableAmount',
    });
  });
});

describe('getTxSignatureRequestPayment — Deploy', () => {
  it('reads a standard payment amount and the header gas price', () => {
    const payment = getTxSignatureRequestPayment(
      deployWith(ExecutableDeployItem.standardPayment('2500000000'), 3),
      '0',
    );

    expect(payment).toMatchObject({
      kind: 'amount',
      amount: '2500000000',
      gasPriceTolerance: 3,
      maxAmount: '7500000000',
      formattedMaxDecimalAmount: '7.5',
    });
  });

  it('reads a standard payment amount above 2^53 exactly', () => {
    const payment = getTxSignatureRequestPayment(
      deployWith(ExecutableDeployItem.standardPayment('123456789012345678901'), 2),
      '0',
    );

    expect(payment).toMatchObject({
      amount: '123456789012345678901',
      maxAmount: '246913578024691357802',
    });
  });

  it('shows an explicit standard payment of 0 as a known 0', () => {
    const payment = getTxSignatureRequestPayment(
      deployWith(ExecutableDeployItem.standardPayment('0')),
      '0',
    );

    expect(payment.kind === 'amount' && payment.amount).toBe('0');
  });

  it.each([
    ['no amount', Args.fromMap({})],
    ['a U64 amount', Args.fromMap({ amount: CLValue.newCLUint64(100) })],
  ])('shows a standard payment with %s as unknown', (_, args) => {
    const payment = ExecutableDeployItem.newModuleBytes(new Uint8Array(), args);

    expect(getTxSignatureRequestPayment(deployWith(payment), '0.05')).toEqual({
      kind: 'unknown',
      reason: 'unreadableAmount',
    });
  });

  it.each([
    ['no amount argument', Args.fromMap({})],
    ['an amount argument', Args.fromMap({ amount: CLValue.newCLUInt512('7000000000') })],
  ])('shows a custom payment with %s as unknown', (_, args) => {
    const payment = ExecutableDeployItem.newModuleBytes(SESSION_WASM, args);

    expect(getTxSignatureRequestPayment(deployWith(payment), '0.05')).toEqual({
      kind: 'unknown',
      reason: 'customPayment',
    });
  });

  it('shows a stored-contract payment as unknown', () => {
    const payment = new ExecutableDeployItem();
    payment.storedContractByHash = new StoredContractByHash(
      ContractHash.newContract('aa'.repeat(32)),
      'pay',
      Args.fromMap({ amount: CLValue.newCLUInt512('5') }),
    );

    expect(getTxSignatureRequestPayment(deployWith(payment), '0.05')).toEqual({
      kind: 'unknown',
      reason: 'customPayment',
    });
  });
});
