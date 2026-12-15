import { SwapQuoteDto } from '.';
import { SwapQuoteType } from '../../../domain';
import type { IDexToken } from '../../../domain';
import type { RawSwapQuote } from '../../repositories/swap/types';

const token = (decimals: number) => ({ decimals }) as IDexToken;

const quote = { amount_in: '123456', amount_out: '2000000', path: [] } as unknown as RawSwapQuote;

describe('SwapQuoteDto', () => {
  it('scales amounts with trusted decimals', () => {
    const dto = new SwapQuoteDto(quote, token(3), token(6), SwapQuoteType.ExactIn);

    expect(dto).toMatchObject({
      amountInDecimal: '123.456',
      amountOutDecimal: '2',
      rate: '0.0162001037',
    });
  });

  it.each([19, 2.5, -1])('leaves an amount unscaled for untrusted decimals %s', decimals => {
    const dto = new SwapQuoteDto(quote, token(decimals), token(6), SwapQuoteType.ExactIn);

    expect(dto).toMatchObject({ amountInDecimal: '123456', amountOutDecimal: '2' });
  });
});
