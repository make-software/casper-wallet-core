import { KeyAlgorithm, makeCsprTransferTransaction, PrivateKey } from 'casper-js-sdk';
import { makeCsprTransferTransactionV1, parseTransferId } from './cspr-transfer';

const TS = '2026-01-01T00:00:00.000Z';
const sender = PrivateKey.generate(KeyAlgorithm.SECP256K1).publicKey.toHex();
const recipient = PrivateKey.generate(KeyAlgorithm.ED25519).publicKey.toHex();

const v1 = (transferId?: string) =>
  makeCsprTransferTransactionV1({
    chainName: 'casper-test',
    senderPublicKeyHex: sender,
    recipientPublicKeyHex: recipient,
    transferAmount: '2500000000',
    paymentAmount: '100000000',
    transferId,
    timestamp: TS,
    gasPrice: 1,
  });

const sdk = (memo?: string) =>
  makeCsprTransferTransaction({
    chainName: 'casper-test',
    senderPublicKeyHex: sender,
    recipientPublicKeyHex: recipient,
    transferAmount: '2500000000',
    memo,
    timestamp: TS,
    casperNetworkApiVersion: '2.0.0',
  });

const idBytes = (tx: ReturnType<typeof v1>) =>
  (tx.toJSON() as any).payload.fields.args.Named.find(([name]: [string]) => name === 'id')?.[1]
    .bytes;

describe('makeCsprTransferTransactionV1', () => {
  it('equals the SDK build without a memo', () => {
    expect(v1().hash.toHex()).toBe(sdk().hash.toHex());
  });

  it('equals the SDK build for memo 777', () => {
    expect(v1('777').hash.toHex()).toBe(sdk('777').hash.toHex());
    expect(idBytes(v1('777'))).toBe('010903000000000000');
  });

  it('carries id Some(0) for transfer id 0', () => {
    expect(idBytes(v1('0'))).toBe('010000000000000000');
  });

  it('carries the exact u64 maximum', () => {
    expect(idBytes(v1('18446744073709551615'))).toBe('01ffffffffffffffff');
  });
});

describe('parseTransferId', () => {
  it.each([
    [undefined, undefined],
    ['', undefined],
    ['0', '0'],
    ['007', '7'],
    ['18446744073709551615', '18446744073709551615'],
  ])('reads %p as %p', (memo, id) => {
    expect(parseTransferId(memo)).toBe(id);
  });

  it.each(['18446744073709551616', 'abc', '-1', '1.5', ' 1'])('refuses %p', memo => {
    expect(() => parseTransferId(memo)).toThrow(
      `Invalid transfer memo "${memo}": expected an unsigned 64-bit integer`,
    );
  });
});
