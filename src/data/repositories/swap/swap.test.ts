import { SwapRepository } from './index';
import { createMockHttpProvider } from '../../../__test-utils__';
import {
  HttpClientError,
  isSwapError,
  isSwapQuoteMismatchError,
  SwapError,
  SwapQuoteType,
  TradeApiUrl,
  WrappedCsprContractPackageHash,
} from '../../../domain';
import type { DexContractPackage, DexTokenApiResponse, RawSwapQuote } from './types';

const WCSPR_HASH = WrappedCsprContractPackageHash.mainnet;

const makeContractPackage = (overrides: Partial<DexContractPackage> = {}): DexContractPackage => ({
  contract_package_hash: 'cph_' + 'a'.repeat(60),
  name: 'Sample Token',
  metadata: {
    decimals: 9,
    name: 'Sample Token',
    symbol: 'STK',
  },
  icon_url: 'https://example.com/icon.png',
  token_market_data: [
    {
      currency_id: 1,
      dex_id: 1,
      latest_rate: 0.5,
      timestamp: '2024-01-01T00:00:00.000Z',
      token_contract_package_hash: 'cph_' + 'a'.repeat(60),
      token_volume_24h: '1000',
      volume_24h: '1000',
    },
  ],
  ...overrides,
});

const makeDexTokenApiResponse = (
  overrides: Partial<DexTokenApiResponse> = {},
): DexTokenApiResponse => ({
  contract_package_hash: 'cph_' + 'a'.repeat(60),
  contract_package: makeContractPackage(),
  is_blacklisted: false,
  is_whitelisted: true,
  sorting_order: 1,
  total_value_locked: '5000',
  ...overrides,
});

const makeRawSwapQuote = (overrides: Partial<RawSwapQuote> = {}): RawSwapQuote => ({
  amount_in: '2000000000',
  amount_out: '1000000000',
  execution_price: '0.5',
  mid_price: '0.5',
  path: ['token-in-hash', 'token-out-hash'],
  price_impact: '0.01',
  recommended_slippage_bps: '50',
  type_id: SwapQuoteType.ExactIn,
  ...overrides,
});

describe('SwapRepository', () => {
  describe('getQuote', () => {
    describe('exact-side amount check', () => {
      const tokenIn = { id: 'token-in-id', packageHash: 'token-in-hash', decimals: 9 } as never;
      const tokenOut = { id: 'token-out-id', packageHash: 'token-out-hash', decimals: 9 } as never;

      const quoteFor = (raw: Partial<RawSwapQuote>, amount: string, typeId: SwapQuoteType) => {
        const http = createMockHttpProvider();
        http.get.mockResolvedValueOnce({ data: makeRawSwapQuote(raw) });
        const repo = new SwapRepository(http, TradeApiUrl, WrappedCsprContractPackageHash);

        return repo.getQuote({ network: 'mainnet', tokenIn, tokenOut, amount, typeId });
      };

      it('resolves an ExactIn quote whose amount_in is the requested amount', async () => {
        await expect(
          quoteFor({ amount_in: '2000000000' }, '2000000000', SwapQuoteType.ExactIn),
        ).resolves.toMatchObject({ amountIn: '2000000000' });
      });

      it('rejects an ExactIn quote whose amount_in differs from the requested amount', async () => {
        const error = await quoteFor(
          { amount_in: '1999999999' },
          '2000000000',
          SwapQuoteType.ExactIn,
        ).catch((e: unknown) => e);

        expect(isSwapQuoteMismatchError(error)).toBe(true);
        expect(isSwapError(error)).toBe(true);
        expect(error).toMatchObject({
          type: 'getQuote',
          requestedAmount: '2000000000',
          quotedAmount: '1999999999',
          quoteType: SwapQuoteType.ExactIn,
        });
      });

      it('ignores amount_out on an ExactIn quote', async () => {
        await expect(
          quoteFor(
            { amount_in: '2000000000', amount_out: '1' },
            '2000000000',
            SwapQuoteType.ExactIn,
          ),
        ).resolves.toMatchObject({ amountOut: '1' });
      });

      it('resolves an ExactOut quote whose amount_out is the requested amount', async () => {
        await expect(
          quoteFor(
            { amount_in: '3000000000', amount_out: '1000000000', type_id: SwapQuoteType.ExactOut },
            '1000000000',
            SwapQuoteType.ExactOut,
          ),
        ).resolves.toMatchObject({ amountOut: '1000000000' });
      });

      it('rejects an ExactOut quote whose amount_out differs, even when amount_in equals the request', async () => {
        const error = await quoteFor(
          { amount_in: '1000000000', amount_out: '1000000001', type_id: SwapQuoteType.ExactOut },
          '1000000000',
          SwapQuoteType.ExactOut,
        ).catch((e: unknown) => e);

        expect(isSwapQuoteMismatchError(error)).toBe(true);
        expect(error).toMatchObject({
          requestedAmount: '1000000000',
          quotedAmount: '1000000001',
          quoteType: SwapQuoteType.ExactOut,
        });
      });

      it('rejects an exact-side amount one base unit off above the float-safe range', async () => {
        const error = await quoteFor(
          { amount_in: '1000000000000000001' },
          '1000000000000000000',
          SwapQuoteType.ExactIn,
        ).catch((e: unknown) => e);

        expect(isSwapQuoteMismatchError(error)).toBe(true);
        expect(error).toMatchObject({ quotedAmount: '1000000000000000001' });
      });

      it.each(['2000000000.0', ''])(
        'rejects an exact-side amount that is not a raw integer string (%p)',
        async amountIn => {
          const error = await quoteFor(
            { amount_in: amountIn },
            '2000000000',
            SwapQuoteType.ExactIn,
          ).catch((e: unknown) => e);

          expect(isSwapQuoteMismatchError(error)).toBe(true);
        },
      );

      it.each([
        ['amount_out', '0', SwapQuoteType.ExactIn, '2000000000'],
        ['amount_out', '', SwapQuoteType.ExactIn, '2000000000'],
        ['amount_out', '4500000.5', SwapQuoteType.ExactIn, '2000000000'],
        ['amount_in', '0', SwapQuoteType.ExactOut, '1000000000'],
        ['amount_in', 'abc', SwapQuoteType.ExactOut, '1000000000'],
      ] as const)(
        'rejects a quote whose bound side %s is not a positive raw integer (%p)',
        async (field, value, typeId, amount) => {
          const exactField = typeId === SwapQuoteType.ExactIn ? 'amount_in' : 'amount_out';
          const error = await quoteFor(
            { [exactField]: amount, [field]: value, type_id: typeId },
            amount,
            typeId,
          ).catch((e: unknown) => e);

          expect(isSwapError(error)).toBe(true);
          expect(error).toMatchObject({ type: 'getQuote' });
          expect(isSwapQuoteMismatchError(error)).toBe(false);
        },
      );

      it('does not report an HTTP failure of the quote request as a mismatch', async () => {
        const http = createMockHttpProvider();
        http.get.mockRejectedValueOnce(
          new HttpClientError('Bad Request', { type: 'getQuote', status: 400 }),
        );
        const repo = new SwapRepository(http, TradeApiUrl, WrappedCsprContractPackageHash);

        const error = await repo
          .getQuote({
            network: 'mainnet',
            tokenIn,
            tokenOut,
            amount: '2000000000',
            typeId: SwapQuoteType.ExactIn,
          })
          .catch((e: unknown) => e);

        expect(isSwapError(error)).toBe(true);
        expect(isSwapQuoteMismatchError(error)).toBe(false);
      });

      it('does not match a plain getQuote SwapError', () => {
        expect(isSwapQuoteMismatchError(new SwapError(new Error('x'), 'getQuote'))).toBe(false);
      });
    });

    it('sends the quote request with package hashes, amount, and type_id', async () => {
      const http = createMockHttpProvider();
      http.get.mockResolvedValueOnce({ data: makeRawSwapQuote() });
      const repo = new SwapRepository(http, TradeApiUrl, WrappedCsprContractPackageHash);

      const tokenIn = { id: 'token-in-id', packageHash: 'token-in-hash', decimals: 9 } as never;
      const tokenOut = {
        id: 'token-out-id',
        packageHash: 'token-out-hash',
        decimals: 9,
      } as never;

      await repo.getQuote({
        network: 'mainnet',
        tokenIn,
        tokenOut,
        amount: '2000000000',
        typeId: SwapQuoteType.ExactIn,
      });

      expect(http.get).toHaveBeenCalledTimes(1);
      const arg = http.get.mock.calls[0][0];
      expect(arg.url).toBe('https://api.cspr.trade/quote');
      expect(arg.params).toEqual({
        token_in: 'token-in-hash',
        token_out: 'token-out-hash',
        amount: '2000000000',
        type_id: SwapQuoteType.ExactIn,
      });
    });

    it('sends ZERO_HASH for the CSPR leg of the quote', async () => {
      const http = createMockHttpProvider();
      http.get.mockResolvedValueOnce({ data: makeRawSwapQuote() });
      const repo = new SwapRepository(http, TradeApiUrl, WrappedCsprContractPackageHash);

      const csprToken = { id: 'cspr', packageHash: WCSPR_HASH, decimals: 9 } as never;
      const tokenOut = {
        id: 'token-out-id',
        packageHash: 'token-out-hash',
        decimals: 9,
      } as never;

      await repo.getQuote({
        network: 'mainnet',
        tokenIn: csprToken,
        tokenOut,
        amount: '2000000000',
        typeId: SwapQuoteType.ExactIn,
      });

      const arg = http.get.mock.calls[0][0];
      expect(arg.params?.token_in).toBe(
        '0000000000000000000000000000000000000000000000000000000000000000',
      );
    });

    it('derives amountInDecimal, amountOutDecimal, and rate from the raw quote', async () => {
      const http = createMockHttpProvider();
      http.get.mockResolvedValueOnce({
        data: makeRawSwapQuote({ amount_in: '2000000000', amount_out: '1000000000' }),
      });
      const repo = new SwapRepository(http, TradeApiUrl, WrappedCsprContractPackageHash);

      const tokenIn = { id: 'token-in-id', packageHash: 'token-in-hash', decimals: 9 } as never;
      const tokenOut = {
        id: 'token-out-id',
        packageHash: 'token-out-hash',
        decimals: 9,
      } as never;

      const quote = await repo.getQuote({
        network: 'mainnet',
        tokenIn,
        tokenOut,
        amount: '2000000000',
        typeId: SwapQuoteType.ExactIn,
      });

      expect(quote.amountInDecimal).toBe('2');
      expect(quote.amountOutDecimal).toBe('1');
      expect(quote.rate).toBe('0.5');
    });
  });

  describe('getDexTokens', () => {
    it('filters by whitelist/blacklist and requests token_market_data + total_value_locked', async () => {
      const http = createMockHttpProvider();
      http.get.mockResolvedValueOnce({ data: [makeDexTokenApiResponse()] });
      const repo = new SwapRepository(http, TradeApiUrl, WrappedCsprContractPackageHash);

      await repo.getDexTokens({ network: 'mainnet' });

      const arg = http.get.mock.calls[0][0];
      expect(arg.url).toBe(
        'https://api.cspr.trade/tokens?includes=token_market_data(1),total_value_locked',
      );
      expect(arg.params).toEqual({ is_whitelisted: true, is_blacklisted: false });
    });

    it('maps the WCSPR record to the synthetic native CSPR token', async () => {
      const http = createMockHttpProvider();
      http.get.mockResolvedValueOnce({
        data: [
          makeDexTokenApiResponse({
            contract_package_hash: WCSPR_HASH,
            contract_package: makeContractPackage({ contract_package_hash: WCSPR_HASH }),
          }),
        ],
      });
      const repo = new SwapRepository(http, TradeApiUrl, WrappedCsprContractPackageHash);

      const [token] = await repo.getDexTokens({ network: 'mainnet' });

      expect(token).toMatchObject({
        id: 'cspr',
        name: 'Casper',
        symbol: 'CSPR',
        packageHash: WCSPR_HASH,
      });
    });

    it('maps an ordinary token by its own contract_package_hash and metadata', async () => {
      const http = createMockHttpProvider();
      const cph = 'cph_' + 'b'.repeat(60);
      http.get.mockResolvedValueOnce({
        data: [
          makeDexTokenApiResponse({
            contract_package_hash: cph,
            contract_package: makeContractPackage({
              contract_package_hash: cph,
              metadata: {
                decimals: 6,
                name: 'Other Token',
                symbol: 'OTK',
              },
            }),
          }),
        ],
      });
      const repo = new SwapRepository(http, TradeApiUrl, WrappedCsprContractPackageHash);

      const [token] = await repo.getDexTokens({ network: 'mainnet' });

      expect(token).toMatchObject({
        id: cph,
        name: 'Other Token',
        symbol: 'OTK',
        decimals: 6,
        packageHash: cph,
      });
    });

    it('picks the lowest dex_id token_market_data entry for fiatRates and volume24h', async () => {
      const http = createMockHttpProvider();
      const cph = 'cph_' + 'd'.repeat(60);
      http.get.mockResolvedValueOnce({
        data: [
          makeDexTokenApiResponse({
            contract_package_hash: cph,
            contract_package: makeContractPackage({
              contract_package_hash: cph,
              token_market_data: [
                {
                  currency_id: 1,
                  dex_id: 3,
                  latest_rate: 9,
                  timestamp: '2024-01-01T00:00:00.000Z',
                  token_contract_package_hash: cph,
                  token_volume_24h: '30',
                  volume_24h: '300',
                },
                {
                  currency_id: 1,
                  dex_id: 1,
                  latest_rate: 7,
                  timestamp: '2024-01-01T00:00:00.000Z',
                  token_contract_package_hash: cph,
                  token_volume_24h: '10',
                  volume_24h: '100',
                },
              ],
            }),
          }),
        ],
      });
      const repo = new SwapRepository(http, TradeApiUrl, WrappedCsprContractPackageHash);

      const [token] = await repo.getDexTokens({ network: 'mainnet' });

      expect(token).toMatchObject({ fiatRates: 7, volume24h: '100' });
    });
  });

  describe('getDexToken', () => {
    it('fetches a single token by hash with the same DTO mapping', async () => {
      const http = createMockHttpProvider();
      const cph = 'cph_' + 'c'.repeat(60);
      http.get.mockResolvedValueOnce({
        data: makeDexTokenApiResponse({
          contract_package_hash: cph,
          contract_package: makeContractPackage({ contract_package_hash: cph }),
        }),
      });
      const repo = new SwapRepository(http, TradeApiUrl, WrappedCsprContractPackageHash);

      const token = await repo.getDexToken({
        network: 'mainnet',
        contractPackageHash: cph,
      });

      const arg = http.get.mock.calls[0][0];
      expect(arg.url).toBe(
        `https://api.cspr.trade/tokens/${cph}?includes=token_market_data(1),total_value_locked`,
      );
      expect(token.id).toBe(cph);
    });
  });

  describe('error wrapping', () => {
    it('wraps a non-domain rejection in a SwapError typed after the failing method', async () => {
      const http = createMockHttpProvider();
      http.get.mockRejectedValueOnce(new Error('boom'));
      const repo = new SwapRepository(http, TradeApiUrl, WrappedCsprContractPackageHash);

      await expect(repo.getDexTokens({ network: 'mainnet' })).rejects.toMatchObject({
        type: 'getDexTokens',
      });
    });

    it('carries the response envelope and status over from a wrapped HttpError', async () => {
      const http = createMockHttpProvider();
      http.get.mockRejectedValueOnce(
        new HttpClientError('Bad Request', {
          type: 'getQuote',
          status: 400,
          data: JSON.stringify({ status: 400, data: { error: { code: 'invalid_input' } } }),
        }),
      );
      const repo = new SwapRepository(http, TradeApiUrl, WrappedCsprContractPackageHash);

      await expect(repo.getDexTokens({ network: 'mainnet' })).rejects.toMatchObject({
        type: 'getDexTokens',
        status: 400,
        data: expect.stringContaining('invalid_input'),
      });
    });

    it('rethrows an inner SwapError as-is instead of wrapping it again', async () => {
      const http = createMockHttpProvider();
      const innerError = new SwapError(new Error('already a swap error'), 'getQuote');
      http.get.mockRejectedValueOnce(innerError);
      const repo = new SwapRepository(http, TradeApiUrl, WrappedCsprContractPackageHash);

      await expect(repo.getDexTokens({ network: 'mainnet' })).rejects.toBe(innerError);
    });
  });

  describe('network without a configured URL', () => {
    it('throws a SwapError instead of requesting against an empty base URL', async () => {
      const http = createMockHttpProvider();
      const repo = new SwapRepository(http, TradeApiUrl, WrappedCsprContractPackageHash);

      await expect(repo.getDexTokens({ network: 'devnet' })).rejects.toBeInstanceOf(SwapError);
      expect(http.get).not.toHaveBeenCalled();
    });
  });
});
