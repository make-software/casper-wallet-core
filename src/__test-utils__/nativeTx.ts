import {
  Args,
  CLValue,
  CLValueParser,
  ContractCallBuilder,
  Conversions,
  PublicKey,
  Transaction,
  TransactionEntryPoint,
  TransactionEntryPointEnum,
  TransactionTarget,
} from 'casper-js-sdk';

/** A Casper 2.0 native transaction with any entry point and arguments, including ones the SDK has no builder for. */
export function buildNativeTx(
  sender: PublicKey,
  entryPoint: TransactionEntryPointEnum,
  args: Record<string, CLValue>,
): Transaction {
  const builder = new ContractCallBuilder()
    .from(sender)
    .byHash('00'.repeat(32))
    .entryPoint('unused')
    .runtimeArgs(Args.fromMap(args))
    .payment(2_500_000_000)
    .chainName('casper-test');
  const fields = builder as unknown as {
    _entryPoint: TransactionEntryPoint;
    _invocationTarget: TransactionTarget;
  };

  fields._entryPoint = new TransactionEntryPoint(entryPoint);
  fields._invocationTarget = new TransactionTarget({});

  return builder.build();
}

export const concatBytes = (...parts: Uint8Array[]): Uint8Array =>
  Uint8Array.from(parts.flatMap(part => [...part]));

const u32Bytes = (value: number) => {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, true);
  return bytes;
};

/** bytesrepr of a list whose items are already serialised. */
export const listBytes = (items: Uint8Array[]): Uint8Array =>
  concatBytes(u32Bytes(items.length), ...items);

/** A `List(Any)` argument carrying exactly `bytes`. */
export const anyListArg = (bytes: Uint8Array): CLValue =>
  CLValueParser.fromJSON({ bytes: Conversions.encodeBase16(bytes), cl_type: { List: 'Any' } });

export const delegatorPublicKeyBytes = (publicKey: Uint8Array): Uint8Array =>
  concatBytes(Uint8Array.of(0), publicKey);

export const delegatorPurseBytes = (purseAddressHex: string): Uint8Array =>
  concatBytes(Uint8Array.of(1), Conversions.decodeBase16(purseAddressHex));

export const reservationBytes = (
  delegator: Uint8Array,
  validatorPublicKey: Uint8Array,
  delegationRate: number,
): Uint8Array => concatBytes(delegator, validatorPublicKey, Uint8Array.of(delegationRate));
