import { Args, CLTypeString, CLTypeUInt512, CLValue, Conversions } from 'casper-js-sdk';
import { ITxSignatureRequestArg } from '../../../../domain';
import { getTxSignatureRequestArgs } from './argumentsParser';

const amountsMap = (entries: [string, string][]) => {
  const map = CLValue.newCLMap(CLTypeString, CLTypeUInt512);
  entries.forEach(([k, v]) => map.map!.append(CLValue.newCLString(k), CLValue.newCLUInt512(v)));
  return map;
};

const mapValue = (arg: ITxSignatureRequestArg) =>
  arg.value as Record<string, ITxSignatureRequestArg>;

const u32Hex = (n: number) => n.toString(16).padStart(8, '0').match(/../g)!.reverse().join('');

const argsWithMap = (entriesHex: string, typeHex: string) =>
  Args.fromBytes(
    Conversions.decodeBase16(
      '01000000' + '010000006d' + u32Hex(entriesHex.length / 2) + entriesHex + typeHex,
    ),
  );

const number = (value: string) => ({ type: 'number', value });

describe('getTxSignatureRequestArgs', () => {
  it('lists every map entry, including one keyed "__proto__"', () => {
    const args = Args.fromMap({
      amounts: amountsMap([
        ['__proto__', '500000000000000'],
        ['alice', '1'],
      ]),
    });

    const amounts = mapValue(getTxSignatureRequestArgs(args, {}, 'casper-test').amounts);

    expect(Object.keys(amounts)).toEqual(['__proto__', 'alice']);
    expect(Object.getOwnPropertyDescriptor(amounts, '__proto__')?.value.value).toBe(
      '500000000000000',
    );
  });

  it('lists a "__proto__" entry of a nested map', () => {
    const inner = amountsMap([['__proto__', '7']]);
    const outer = CLValue.newCLMap(CLTypeString, inner.type);
    outer.map!.append(CLValue.newCLString('inner'), inner);

    const parsed = getTxSignatureRequestArgs(Args.fromMap({ outer }), {}, 'casper-test');

    expect(Object.keys(mapValue(mapValue(parsed.outer).inner))).toEqual(['__proto__']);
  });
  it('lists the entries of a map whose keys print alike as key-value pairs', () => {
    const nonCanonicalFive = '020500';
    const args = argsWithMap(
      '02000000' + '0105' + '0100000000000000' + nonCanonicalFive + '0200000000000000',
      '110805',
    );

    expect(getTxSignatureRequestArgs(args, {}, 'casper').m).toEqual({
      type: 'list',
      value: [
        { type: 'tuple', value: [number('5'), number('1')] },
        { type: 'tuple', value: [number('5'), number('2')] },
      ],
    });
  });

  it('lists every entry of a map with a repeated key as key-value pairs', () => {
    const args = argsWithMap(
      '02000000' + '0100000061' + '0100000000000000' + '0100000061' + '0200000000000000',
      '110a05',
    );

    expect(getTxSignatureRequestArgs(args, {}, 'casper').m).toEqual({
      type: 'list',
      value: [
        { type: 'tuple', value: [{ type: 'string', value: 'a' }, number('1')] },
        { type: 'tuple', value: [{ type: 'string', value: 'a' }, number('2')] },
      ],
    });
  });
});
