import {
  Args,
  CLTypeUInt8,
  CLValue,
  Conversions,
  Key,
  KeyAlgorithm,
  PrivateKey,
  SessionBuilder,
  Transaction,
} from 'casper-js-sdk';
import { getTxSignatureRequestWasmProxyAction } from './wasmProxyAction';

const PACKAGE = 'e6e783a9ae53d220e33a23ccb6f3717a0045efbd274f3c32507e4277ec5da62d';
const A = 'aa'.repeat(32);
const B = 'bb'.repeat(32);
const ONE_AMOUNT_ARG = '0100000006000000616d6f756e74050000000400ca9a3b08';

const accountKey = (hash: string) => CLValue.newCLKey(Key.newKey(`account-hash-${hash}`));
const packageHash = (hex = PACKAGE) => CLValue.newCLByteArray(Conversions.decodeBase16(hex));
const embedded = (hex: string) =>
  CLValue.newCLList(
    CLTypeUInt8,
    Array.from(Conversions.decodeBase16(hex), b => CLValue.newCLUint8(b)),
  );
const embeddedArgs = (args: Record<string, CLValue>) =>
  embedded(Conversions.encodeBase16(Args.fromMap(args).toBytes()));

const buildProxyTx = (args: Record<string, CLValue>): Transaction =>
  new SessionBuilder()
    .wasm(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))
    .from(PrivateKey.generate(KeyAlgorithm.ED25519).publicKey)
    .chainName('casper-test')
    .payment(15_000_000_000)
    .runtimeArgs(Args.fromMap(args))
    .build();

const proxyArgs = (extra: Record<string, CLValue> = {}) => ({
  contract_package_hash: packageHash(),
  entry_point: CLValue.newCLString('buy'),
  args: embedded(ONE_AMOUNT_ARG),
  attached_value: CLValue.newCLUInt512('1000000000'),
  ...extra,
});

const run = (args: Record<string, CLValue>, rate = '0.05') =>
  getTxSignatureRequestWasmProxyAction(buildProxyTx(args), rate, {}, null);

describe('getTxSignatureRequestWasmProxyAction — arg groups and attached value', () => {
  it('keeps an outer and an embedded arg of the same name apart', () => {
    const action = run(
      proxyArgs({
        args: embeddedArgs({ recipient: accountKey(B) }),
        recipient: accountKey(A),
      }),
    );

    expect(action?.args.recipient.value).toBe(B);
    expect(action?.proxyArgs.recipient.value).toBe(A);
  });

  it('lists no proxy plumbing in proxyArgs', () => {
    expect(run(proxyArgs())?.proxyArgs).toEqual({});
  });

  it('treats package_hash as plumbing when it is the only package arg', () => {
    const rest: Record<string, CLValue> = proxyArgs();
    delete rest.contract_package_hash;
    const action = run({ ...rest, package_hash: packageHash() });

    expect(action?.proxyArgs).toEqual({});
    expect(action?.contractPackageHash).toBe(PACKAGE);
  });

  it('returns null attached value fields when attached_value is absent', () => {
    const rest: Record<string, CLValue> = proxyArgs();
    delete rest.attached_value;
    const action = run(rest);

    expect(action?.type).toBe('WASM_PROXY');
    expect(action?.attachedValue).toBeNull();
    expect(action?.attachedValueDecimal).toBeNull();
    expect(action?.formattedAttachedValue).toBeNull();
    expect(action?.attachedValueFiat).toBeNull();
  });

  it('is not a proxy action when attached_value is not U512', () => {
    expect(run(proxyArgs({ attached_value: CLValue.newCLUint64(5) }))).toBeNull();
  });

  it('shows one mote exactly and marks it as dust', () => {
    const action = run(proxyArgs({ attached_value: CLValue.newCLUInt512('1') }));

    expect(action?.attachedValue).toBe('1');
    expect(action?.attachedValueDecimal).toBe('0.000000001');
    expect(action?.formattedAttachedValue).toBe('<0.00001');
  });

  it('shows an empty fiat value at a zero rate', () => {
    expect(run(proxyArgs(), '0')?.attachedValueFiat).toBe('');
  });
});
