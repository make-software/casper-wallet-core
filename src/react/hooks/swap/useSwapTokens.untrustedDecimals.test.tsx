/**
 * @jest-environment jsdom
 */
import { act, waitFor } from '@testing-library/react';

import { useSwapTokens } from './useSwapTokens';

import {
  renderHookWithQueryClient,
  stubDexContractRepository,
  stubSwapRepository,
  stubTokensRepository,
  TEST_PUBLIC_KEY,
} from '../../../__test-utils__/render-hook';
import type { IDexToken } from '../../../domain/swap';
import type { ITokenWithFiatBalance } from '../../../domain/tokens';

const network = 'mainnet' as const;

const dexToken = (id: string, decimals: number): IDexToken =>
  ({ id, packageHash: id, decimals, symbol: id.toUpperCase() }) as IDexToken;

const renderSwapTokens = (tokenIn: IDexToken, tokenOut: IDexToken, quote: unknown) => {
  const held = {
    contractPackageHash: tokenIn.packageHash,
    balance: '123456',
    decimals: tokenIn.decimals,
    decimalBalance: '123456',
  } as ITokenWithFiatBalance;

  const deps = {
    swapRepository: stubSwapRepository({
      getDexTokens: jest.fn().mockResolvedValue([tokenIn, tokenOut]),
      getQuote: jest.fn().mockResolvedValue(quote),
    }),
    tokensRepository: stubTokensRepository({
      getCsprBalance: jest.fn().mockResolvedValue({ liquidBalance: '0' }),
      getTokens: jest.fn().mockResolvedValue([held]),
    }),
    dexContractRepository: stubDexContractRepository({
      getLatestBlockTime: jest.fn().mockResolvedValue(Date.now()),
      checkApprovalRequired: jest.fn().mockResolvedValue(false),
    }),
  };

  return renderHookWithQueryClient(() =>
    useSwapTokens({ network, activePublicKey: TEST_PUBLIC_KEY, slippage: 3, ...deps }),
  );
};

describe('useSwapTokens with untrusted token decimals', () => {
  it.each([19, 2.5, -1])('keeps Max within the raw balance for decimals %s', async decimals => {
    const tokenIn = dexToken('bad', decimals);
    const tokenOut = dexToken('good', 6);
    const { result } = renderSwapTokens(tokenIn, tokenOut, null);

    await act(async () => {
      result.current.setInitialTokens(tokenIn, tokenOut);
    });
    await waitFor(() => expect(result.current.getRawTokenBalance('first')).toBe('123456'));

    await act(async () => {
      result.current.updateAmount('first', result.current.getMaxUsableBalance('first'));
    });

    expect(result.current.tokenAmounts.first).toEqual({ formatted: '123456', raw: '123456' });
    expect(result.current.isAmountExceedsBalance('first')).toBe(false);
  });

  it('reads the quoted raw amount of an untrusted-decimals token unscaled', async () => {
    const tokenIn = dexToken('bad', 19);
    const tokenOut = dexToken('good', 6);
    const { result } = renderSwapTokens(tokenIn, tokenOut, {
      path: [tokenIn.packageHash, tokenOut.packageHash],
      amountInDecimal: '123456',
      amountOutDecimal: '2.25',
      rate: '1',
      priceImpact: '0.1',
    });

    await act(async () => {
      result.current.setInitialTokens(tokenIn, tokenOut);
    });
    await act(async () => {
      result.current.updateAmount('first', '123456');
    });

    await waitFor(() => expect(result.current.quotedTrade).not.toBeNull(), { timeout: 3000 });

    expect(result.current.quotedTrade).toMatchObject({
      firstToken: { amountFormatted: '123456', amountRaw: '123456' },
      secondToken: { amountFormatted: '2.25', amountRaw: '2250000' },
    });
  });
});
