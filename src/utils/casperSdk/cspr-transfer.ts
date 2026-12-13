import {
  Args,
  CLValue,
  DEFAULT_DEPLOY_TTL,
  Duration,
  InitiatorAddr,
  PaymentLimitedMode,
  PricingMode,
  PublicKey,
  Timestamp,
  Transaction,
  TransactionEntryPoint,
  TransactionEntryPointEnum,
  TransactionScheduling,
  TransactionTarget,
  TransactionV1,
  TransactionV1Payload,
} from 'casper-js-sdk';
import Decimal from 'decimal.js';

export const CSPR_TRANSFER_PAYMENT_MOTES = '100000000';

const U64_MAX = new Decimal('18446744073709551615');

/** The canonical decimal transfer id for a memo; `undefined` for no memo. @throws Error when the memo is not a u64. */
export const parseTransferId = (memo?: string): string | undefined => {
  if (memo === undefined || memo === '') {
    return undefined;
  }

  if (!/^\d+$/.test(memo) || new Decimal(memo).gt(U64_MAX)) {
    throw new Error(`Invalid transfer memo "${memo}": expected an unsigned 64-bit integer`);
  }

  return new Decimal(memo).toFixed();
};

export interface IMakeCsprTransferTransactionV1Params {
  chainName: string;
  senderPublicKeyHex: string;
  recipientPublicKeyHex: string;
  transferAmount: string;
  paymentAmount: string;
  transferId?: string;
  timestamp: string;
  gasPrice: number;
  ttl?: number;
}

/** A native-transfer TransactionV1; `transferId` (any u64, `'0'` included) becomes `id = Some(transferId)`. */
export const makeCsprTransferTransactionV1 = ({
  chainName,
  senderPublicKeyHex,
  recipientPublicKeyHex,
  transferAmount,
  paymentAmount,
  transferId,
  timestamp,
  gasPrice,
  ttl = DEFAULT_DEPLOY_TTL,
}: IMakeCsprTransferTransactionV1Params): Transaction => {
  const args = Args.fromMap({});
  args.insert('target', CLValue.newCLPublicKey(PublicKey.fromHex(recipientPublicKeyHex)));
  args.insert('amount', CLValue.newCLUInt512(transferAmount));

  if (transferId !== undefined) {
    args.insert('id', CLValue.newCLOption(CLValue.newCLUint64(transferId)));
  }

  const paymentLimited = new PaymentLimitedMode();
  paymentLimited.standardPayment = true;
  paymentLimited.paymentAmount = Number(paymentAmount);
  paymentLimited.gasPriceTolerance = gasPrice;
  const pricingMode = new PricingMode();
  pricingMode.paymentLimited = paymentLimited;

  const payload = TransactionV1Payload.build({
    initiatorAddr: new InitiatorAddr(PublicKey.fromHex(senderPublicKeyHex)),
    timestamp: Timestamp.fromJSON(timestamp),
    ttl: new Duration(ttl),
    chainName,
    pricingMode,
    args,
    transactionTarget: new TransactionTarget({}),
    entryPoint: new TransactionEntryPoint(TransactionEntryPointEnum.Transfer),
    scheduling: new TransactionScheduling({}),
  });

  return Transaction.fromTransactionV1(TransactionV1.makeTransactionV1(payload));
};
