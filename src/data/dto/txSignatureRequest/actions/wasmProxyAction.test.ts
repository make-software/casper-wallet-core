import {
  Args,
  CLTypeString,
  CLTypeUInt32,
  CLTypeUInt64,
  CLTypeUInt8,
  CLTypeUref,
  CLValue,
  Conversions,
  Key,
  KeyAlgorithm,
  PrivateKey,
  SessionBuilder,
  Transaction,
  URef,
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

  it('keeps an outer arg with no embedded counterpart out of the target args', () => {
    const action = run(proxyArgs({ owner: accountKey(A) }));

    expect(Object.keys(action!.args)).toEqual(['amount']);
    expect(action!.proxyArgs.owner.value).toBe(A);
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

const DUPLICATE_NAMES =
  '02000000' +
  '06000000616d6f756e74' +
  '02000000' +
  '0101' +
  '08' +
  '06000000616d6f756e74' +
  '02000000' +
  '0102' +
  '08';

const REPEATED_KEY_MAP =
  '02000000' + '0100000061' + '0100000000000000' + '0100000061' + '0200000000000000';
const STRING_U64_MAP_TYPE = '110a05';

const u32Hex = (n: number) => n.toString(16).padStart(8, '0').match(/../g)!.reverse().join('');

/** Embedded args holding one argument `m` with the given value bytes and CL type bytes. */
const oneArg = (valueHex: string, typeHex: string) =>
  '01000000' + '010000006d' + u32Hex(valueHex.length / 2) + valueHex + typeHex;

const MAP_KEY_COLLISION = oneArg(REPEATED_KEY_MAP, STRING_U64_MAP_TYPE);

describe('getTxSignatureRequestWasmProxyAction — embedded args', () => {
  const stringMap = () => {
    const map = CLValue.newCLMap(CLTypeString, CLTypeUInt64);
    map.map!.append(CLValue.newCLString('a'), CLValue.newCLUint64(1));
    map.map!.append(CLValue.newCLString('b'), CLValue.newCLUint64(2));
    return map;
  };

  it.each([
    ['a map', stringMap],
    ['an empty option', () => CLValue.newCLOption(null, CLTypeString)],
    ['a filled option', () => CLValue.newCLOption(CLValue.newCLString('s'))],
    [
      'a list',
      () => CLValue.newCLList(CLTypeString, [CLValue.newCLString('a'), CLValue.newCLString('b')]),
    ],
  ])('accepts a well-formed SDK-written argument: %s', (_, value) => {
    const action = run(proxyArgs({ args: embeddedArgs({ m: value() }) }));

    expect(action?.type).toBe('WASM_PROXY');
    expect(action?.args.m).toBeDefined();
  });

  it.each([
    ['duplicate argument names', DUPLICATE_NAMES],
    ['a repeated map key', MAP_KEY_COLLISION],
    ['trailing bytes', `${ONE_AMOUNT_ARG}ff`],
    ['truncated bytes', ONE_AMOUNT_ARG.slice(0, -4)],
    ['an empty list', ''],
    ['a non-canonical option tag', '01000000' + '0100000078' + '02000000' + '0207' + '0d03'],
  ])('is not a proxy action for %s', (_, hex) => {
    expect(run(proxyArgs({ args: embedded(hex) }))).toBeNull();
  });

  it.each([
    ['in a list', '01000000' + REPEATED_KEY_MAP, '0e' + STRING_U64_MAP_TYPE],
    ['in an option', '01' + REPEATED_KEY_MAP, '0d' + STRING_U64_MAP_TYPE],
    ['in a 1-tuple', REPEATED_KEY_MAP, '12' + STRING_U64_MAP_TYPE],
    ['as a map value', '01000000' + '010000006b' + REPEATED_KEY_MAP, '110a' + STRING_U64_MAP_TYPE],
  ])('is not a proxy action for a repeated map key %s', (_, valueHex, typeHex) => {
    expect(run(proxyArgs({ args: embedded(oneArg(valueHex, typeHex)) }))).toBeNull();
  });

  it('is not a proxy action for a map whose keys print alike', () => {
    const nonCanonicalFive = '020500';
    const value = '02000000' + '0105' + '0100000000000000' + nonCanonicalFive + '0200000000000000';

    expect(run(proxyArgs({ args: embedded(oneArg(value, '110805')) }))).toBeNull();
  });

  it('accepts a nested map without a repeated key', () => {
    const inner = '01000000' + '0100000061' + '0100000000000000';
    const action = run(
      proxyArgs({ args: embedded(oneArg('01000000' + inner, '0e' + STRING_U64_MAP_TYPE)) }),
    );

    expect(action?.type).toBe('WASM_PROXY');
  });

  const PURSE = `uref-${'aa'.repeat(32)}-007`;
  const purse = () => CLValue.newCLUref(URef.fromString(PURSE));
  const purseMapKey = () => {
    const map = CLValue.newCLMap(CLTypeUref, CLTypeUInt64);
    map.map!.append(purse(), CLValue.newCLUint64(1));
    return map;
  };
  const purseMapValue = () => {
    const map = CLValue.newCLMap(CLTypeString, CLTypeUref);
    map.map!.append(CLValue.newCLString('a'), purse());
    return map;
  };

  it.each([
    ['a URef', purse],
    ['a URef key', () => CLValue.newCLKey(Key.newKey(PURSE))],
    ['a URef in an option', () => CLValue.newCLOption(purse())],
    ['a URef in a list', () => CLValue.newCLList(CLTypeUref, [purse()])],
    ['a URef as a map value', purseMapValue],
    ['a URef in a 1-tuple', () => CLValue.newCLTuple1(purse())],
    ['a URef in a tuple', () => CLValue.newCLTuple2(CLValue.newCLString('a'), purse())],
    [
      'a URef in a 3-tuple',
      () => CLValue.newCLTuple3(CLValue.newCLString('a'), CLValue.newCLString('b'), purse()),
    ],
    ['a URef in a result', () => CLValue.newCLResult(CLTypeUref, CLTypeString, purse(), true)],
    [
      'a URef in a result error',
      () => CLValue.newCLResult(CLTypeString, CLTypeUref, purse(), false),
    ],
  ])('is not a proxy action when an embedded arg carries %s', (_, value) => {
    const args = embeddedArgs({ cargo_purse: value() });

    expect(run(proxyArgs({ args, attached_value: CLValue.newCLUInt512('0') }))).toBeNull();
  });

  it('is not a proxy action when an embedded map keyed by a URef cannot be decoded', () => {
    const args = embeddedArgs({ cargo_purse: purseMapKey() });

    expect(run(proxyArgs({ args, attached_value: CLValue.newCLUInt512('0') }))).toBeNull();
  });

  it('is not a proxy action when a decoded embedded map is keyed by a URef', () => {
    const decoded = Args.fromMap({ cargo_purse: purseMapKey() });
    const fromBytes = jest.spyOn(Args, 'fromBytes').mockReturnValueOnce(decoded);

    try {
      const args = embedded(Conversions.encodeBase16(decoded.toBytes()));

      expect(run(proxyArgs({ args, attached_value: CLValue.newCLUInt512('0') }))).toBeNull();
      expect(fromBytes).toHaveBeenCalledTimes(1);
    } finally {
      fromBytes.mockRestore();
    }
  });

  it('is not a proxy action when args is not a byte list', () => {
    expect(run(proxyArgs({ args: CLValue.newCLString('x') }))).toBeNull();
  });

  it('is not a proxy action when args is a list of non-byte elements with valid arg bytes', () => {
    const bytes = Conversions.decodeBase16(ONE_AMOUNT_ARG);
    const view = new DataView(bytes.buffer);
    const words = Array.from({ length: bytes.length / 4 }, (_, i) =>
      CLValue.newCLUInt32(view.getUint32(i * 4, true)),
    );

    expect(run(proxyArgs({ args: CLValue.newCLList(CLTypeUInt32, words) }))).toBeNull();
  });

  it('shows no target args when the session has no args', () => {
    const rest: Record<string, CLValue> = proxyArgs();
    delete rest.args;
    const action = run(rest);

    expect(action?.type).toBe('WASM_PROXY');
    expect(action?.args).toEqual({});
  });
});
