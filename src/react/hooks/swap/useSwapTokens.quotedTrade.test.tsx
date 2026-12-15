/**
 * @jest-environment jsdom
 */
import '../../../__test-utils__/textEncoder';

import { act, waitFor } from '@testing-library/react';

import { useSwapTokens } from './useSwapTokens';

import { createMockHttpProvider } from '../../../__test-utils__';
import { SwapRepository } from '../../../data/repositories/swap';
import {
  isSwapQuoteMismatchError,
  SwapQuoteMismatchError,
  SwapQuoteType,
  TradeApiUrl,
  WrappedCsprContractPackageHash,
} from '../../../domain';

import {
  renderHookWithQueryClient,
  stubDexContractRepository,
  stubSwapRepository,
  stubTokensRepository,
  TEST_PUBLIC_KEY,
} from '../../../__test-utils__/render-hook';
import type { IDexToken, ISwapQuote } from '../../../domain/swap';

const network = 'mainnet' as const;

const dexToken = (id: string, decimals: number): IDexToken =>
  ({ id, packageHash: `${id}-hash`, decimals, symbol: id.toUpperCase() }) as IDexToken;

const TOKEN_IN = dexToken('token-in', 9);
const TOKEN_OUT = dexToken('token-out', 6);

const makeDeps = (quote: unknown) => ({
  swapRepository: stubSwapRepository({
    getDexTokens: jest.fn().mockResolvedValue([TOKEN_IN, TOKEN_OUT]),
    getQuote: jest.fn().mockResolvedValue(quote),
  }),
  tokensRepository: stubTokensRepository({
    getCsprBalance: jest.fn().mockResolvedValue({ liquidBalance: '0' }),
    getTokens: jest.fn().mockResolvedValue([]),
  }),
  dexContractRepository: stubDexContractRepository({
    getLatestBlockTime: jest.fn().mockResolvedValue(Date.now()),
    checkApprovalRequired: jest.fn().mockResolvedValue(false),
  }),
});

const renderSwapTokens = (quote: unknown) => {
  const deps = makeDeps(quote);

  return renderHookWithQueryClient(() =>
    useSwapTokens({ network, activePublicKey: TEST_PUBLIC_KEY, slippage: 3, ...deps }),
  );
};

describe('useSwapTokens quotedTrade', () => {
  it('is null while no quote is in hand', async () => {
    const { result } = renderSwapTokens(null);

    await act(async () => undefined);

    expect(result.current.quotedTrade).toBeNull();
  });

  // The stubbed quote echoes an `amountInDecimal` the form never held.
  it('reads both amounts and the route off the same quote, not off the form', async () => {
    const { result } = renderSwapTokens({
      path: [TOKEN_IN.packageHash, TOKEN_OUT.packageHash],
      amountInDecimal: '1.5',
      amountOutDecimal: '2.25',
      rate: '1.5',
      priceImpact: '0.1',
    });

    await act(async () => {
      result.current.setInitialTokens(TOKEN_IN, TOKEN_OUT);
    });

    await act(async () => {
      result.current.updateAmount('first', '9');
    });

    await waitFor(() => expect(result.current.quotedTrade).not.toBeNull(), { timeout: 3000 });

    expect(result.current.quotedTrade).toMatchObject({
      firstToken: { id: TOKEN_IN.id, amountFormatted: '1.5', amountRaw: '1500000000' },
      secondToken: { id: TOKEN_OUT.id, amountFormatted: '2.25', amountRaw: '2250000' },
      path: [TOKEN_IN.packageHash, TOKEN_OUT.packageHash],
    });
  });
});

describe('useSwapTokens quotedTrade against the requested amount', () => {
  const renderWithRawQuote = (rawQuote: Record<string, unknown>) => {
    const http = createMockHttpProvider();
    http.get.mockResolvedValue({ data: rawQuote });
    const swapRepository = new SwapRepository(http, TradeApiUrl, WrappedCsprContractPackageHash);
    jest.spyOn(swapRepository, 'getDexTokens').mockResolvedValue([TOKEN_IN, TOKEN_OUT]);
    const { tokensRepository, dexContractRepository } = makeDeps(null);

    return renderHookWithQueryClient(() =>
      useSwapTokens({
        network,
        activePublicKey: TEST_PUBLIC_KEY,
        slippage: 3,
        swapRepository,
        tokensRepository,
        dexContractRepository,
      }),
    );
  };

  const rawQuote = (amountIn: string, amountOut: string) => ({
    amount_in: amountIn,
    amount_out: amountOut,
    execution_price: '0.5',
    mid_price: '0.5',
    path: [TOKEN_IN.packageHash, TOKEN_OUT.packageHash],
    price_impact: '0.01',
    recommended_slippage_bps: '50',
    type_id: 1,
  });

  it('gives no quotedTrade when the ExactIn quote is for a different amount_in', async () => {
    const { result } = renderWithRawQuote(rawQuote('8000000000', '4000000'));

    await act(async () => {
      result.current.setInitialTokens(TOKEN_IN, TOKEN_OUT);
    });
    await act(async () => {
      result.current.updateAmount('first', '9');
    });

    await waitFor(() => expect(result.current.quoteData.error).toBeTruthy(), { timeout: 3000 });

    expect(isSwapQuoteMismatchError(result.current.quoteData.error)).toBe(true);
    expect(result.current.quoteData.data).toBeUndefined();
    expect(result.current.quotedTrade).toBeNull();
    expect(result.current.isFormValid).toBe(false);
  });

  it('gives no quotedTrade when the ExactOut quote is for a different amount_out', async () => {
    const { result } = renderWithRawQuote(rawQuote('2000000', '1999999'));

    await act(async () => {
      result.current.setInitialTokens(TOKEN_IN, TOKEN_OUT);
    });
    await act(async () => {
      result.current.updateAmount('second', '2');
    });

    await waitFor(() => expect(result.current.quoteData.error).toBeTruthy(), { timeout: 3000 });

    expect(isSwapQuoteMismatchError(result.current.quoteData.error)).toBe(true);
    expect(result.current.quoteData.error).toMatchObject({
      quoteType: SwapQuoteType.ExactOut,
      requestedAmount: '2000000',
      quotedAmount: '1999999',
    });
    expect(result.current.quotedTrade).toBeNull();
  });

  it('builds quotedTrade when the ExactIn quote is for the requested amount_in', async () => {
    const { result } = renderWithRawQuote(rawQuote('9000000000', '4500000'));

    await act(async () => {
      result.current.setInitialTokens(TOKEN_IN, TOKEN_OUT);
    });
    await act(async () => {
      result.current.updateAmount('first', '9');
    });

    await waitFor(() => expect(result.current.quotedTrade).not.toBeNull(), { timeout: 3000 });

    expect(result.current.quoteData.error).toBeNull();
    expect(result.current.quotedTrade).toMatchObject({
      firstToken: { amountRaw: '9000000000' },
      secondToken: { amountRaw: '4500000' },
    });
  });
});

describe('useSwapTokens after a failed quote refresh', () => {
  const HASH_IN = 'a'.repeat(64);
  const HASH_OUT = 'b'.repeat(64);
  const CEP18_IN = { ...dexToken(HASH_IN, 9), packageHash: HASH_IN } as IDexToken;
  const CEP18_OUT = { ...dexToken(HASH_OUT, 6), packageHash: HASH_OUT } as IDexToken;

  const QUOTE = {
    amountIn: '9000000000',
    amountOut: '4500000',
    path: [HASH_IN, HASH_OUT],
    amountInDecimal: '9',
    amountOutDecimal: '4.5',
    rate: '0.5',
    priceImpact: '0.1',
  };

  const renderRefreshing = () => {
    let failWith: Error | null = null;
    const getQuote = jest.fn(async () => {
      if (failWith) throw failWith;

      return QUOTE as unknown as ISwapQuote;
    });
    const deps = makeDeps(null);
    const swapRepository = stubSwapRepository({
      getDexTokens: jest.fn().mockResolvedValue([CEP18_IN, CEP18_OUT]),
      getQuote,
    });
    const tokensRepository = stubTokensRepository({
      getCsprBalance: jest.fn().mockResolvedValue({ liquidBalance: '1000000000000000' }),
      getTokens: jest
        .fn()
        .mockResolvedValue([
          { contractPackageHash: HASH_IN, balance: '100000000000', decimals: 9 },
        ]),
    });

    const rendered = renderHookWithQueryClient(() =>
      useSwapTokens({
        network,
        activePublicKey: TEST_PUBLIC_KEY,
        slippage: 3,
        ...deps,
        swapRepository,
        tokensRepository,
      }),
    );

    return { ...rendered, failNextRefreshWith: (e: Error | null) => (failWith = e) };
  };

  const enterNine = async (result: ReturnType<typeof renderRefreshing>['result']) => {
    await act(async () => {
      result.current.setInitialTokens(CEP18_IN, CEP18_OUT);
    });
    await act(async () => {
      result.current.updateAmount('first', '9');
    });
    await waitFor(() => expect(result.current.isFormValid).toBe(true), { timeout: 3000 });
    expect(result.current.quotedTrade).not.toBeNull();
  };

  const refresh = async (result: ReturnType<typeof renderRefreshing>['result']) => {
    await act(async () => {
      await result.current.quoteData.refetch();
    });
  };

  it('gives no quotedTrade and an invalid form while the last refresh failed', async () => {
    const { result, failNextRefreshWith } = renderRefreshing();
    await enterNine(result);

    failNextRefreshWith(new Error('trade API unavailable'));
    await refresh(result);

    await waitFor(() => expect(result.current.quoteData.error).toBeTruthy());
    expect(result.current.quoteData.data).toBeDefined();
    expect(result.current.quotedTrade).toBeNull();
    expect(result.current.isFormValid).toBe(false);
  });

  it('gives no quotedTrade while the last refresh was a mismatched quote', async () => {
    const { result, failNextRefreshWith } = renderRefreshing();
    await enterNine(result);

    failNextRefreshWith(
      new SwapQuoteMismatchError('9000000000', '8000000000', SwapQuoteType.ExactIn),
    );
    await refresh(result);

    await waitFor(() =>
      expect(isSwapQuoteMismatchError(result.current.quoteData.error)).toBe(true),
    );
    expect(result.current.quotedTrade).toBeNull();
    expect(result.current.isFormValid).toBe(false);
  });

  it('offers the trade again once a refresh succeeds', async () => {
    const { result, failNextRefreshWith } = renderRefreshing();
    await enterNine(result);

    failNextRefreshWith(new Error('trade API unavailable'));
    await refresh(result);
    await waitFor(() => expect(result.current.quotedTrade).toBeNull());

    failNextRefreshWith(null);
    await refresh(result);

    await waitFor(() => expect(result.current.quotedTrade).not.toBeNull());
    expect(result.current.quoteData.error).toBeNull();
    expect(result.current.isFormValid).toBe(true);
  });
});
