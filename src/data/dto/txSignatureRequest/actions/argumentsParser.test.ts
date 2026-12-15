import { Args, CLTypeString, CLTypeUInt512, CLValue } from 'casper-js-sdk';
import { ITxSignatureRequestArg } from '../../../../domain';
import { getTxSignatureRequestArgs } from './argumentsParser';

const amountsMap = (entries: [string, string][]) => {
  const map = CLValue.newCLMap(CLTypeString, CLTypeUInt512);
  entries.forEach(([k, v]) => map.map!.append(CLValue.newCLString(k), CLValue.newCLUInt512(v)));
  return map;
};

const mapValue = (arg: ITxSignatureRequestArg) =>
  arg.value as Record<string, ITxSignatureRequestArg>;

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
});
