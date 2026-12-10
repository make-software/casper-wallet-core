import { AccountInfoRepository } from './index';
import {
  createMockHttpProvider,
  makeAccountsInfoResponse,
  makeCsprBalanceResponse,
  makeFakePublicKey,
} from '../../../__test-utils__';
import { getAccountHashFromPublicKey } from '../../../utils/casperSdk/accountHash';
import {
  AccountInfoError,
  CasperWalletApiByNetworkUrl,
  HttpClientNotFoundError,
} from '../../../domain';
import type { ICloudTransactionFeedItem } from '../deploys';

const makeLogger = () => ({
  log: jest.fn(),
  logGroup: jest.fn(),
  logGroupEnd: jest.fn(),
  reportError: jest.fn(),
});

describe('AccountInfoRepository', () => {
  describe('getAccountsInfo', () => {
    it('POSTs account hashes and returns a hash-keyed map', async () => {
      const http = createMockHttpProvider();
      http.post.mockResolvedValueOnce({ data: [makeAccountsInfoResponse()] });
      const repo = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl);

      const out = await repo.getAccountsInfo({
        network: 'mainnet',
        accountHashes: ['a'.repeat(64)],
      });
      expect(http.post).toHaveBeenCalledTimes(1);
      expect(Object.keys(out)).toHaveLength(1);
    });

    it('caches result in accountsInfoMapCache', async () => {
      const http = createMockHttpProvider();
      http.post.mockResolvedValueOnce({ data: [makeAccountsInfoResponse()] });
      const repo = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl);

      await repo.getAccountsInfo({ network: 'mainnet', accountHashes: ['a'.repeat(64)] });

      expect(Object.keys(repo.accountsInfoMapCache)).toContain('a'.repeat(64));
    });

    it('reports an API public key that does not hash to its account hash', async () => {
      const http = createMockHttpProvider();
      http.post.mockResolvedValueOnce({
        data: [makeAccountsInfoResponse({ account_hash: 'ab'.repeat(32) })],
      });
      const logger = makeLogger();
      const repo = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl, logger);

      const out = await repo.getAccountsInfo({
        network: 'mainnet',
        accountHashes: ['ab'.repeat(32)],
      });

      expect(out['ab'.repeat(32)].publicKey).toBe('');
      expect(logger.reportError).toHaveBeenCalledTimes(1);
      expect(String(logger.reportError.mock.calls[0][0])).toContain('ab'.repeat(32));
    });

    it('does not report an API public key that hashes to its account hash', async () => {
      const http = createMockHttpProvider();
      const accountHash = getAccountHashFromPublicKey(makeFakePublicKey());
      http.post.mockResolvedValueOnce({
        data: [
          makeAccountsInfoResponse({ public_key: makeFakePublicKey(), account_hash: accountHash }),
        ],
      });
      const logger = makeLogger();
      const repo = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl, logger);

      const out = await repo.getAccountsInfo({ network: 'mainnet', accountHashes: [accountHash] });

      expect(out[accountHash].publicKey).toBe(makeFakePublicKey());

      expect(logger.reportError).not.toHaveBeenCalled();
    });

    it('wraps unknown errors in AccountInfoError', async () => {
      const http = createMockHttpProvider();
      http.post.mockRejectedValueOnce(new Error('fail'));
      const repo = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl);

      await expect(
        repo.getAccountsInfo({ network: 'mainnet', accountHashes: ['a'] }),
      ).rejects.toBeInstanceOf(AccountInfoError);
    });
  });

  describe('getAccountsBalances', () => {
    it('returns balance map keyed by accountHash', async () => {
      const http = createMockHttpProvider();
      http.post.mockResolvedValueOnce({ data: [makeCsprBalanceResponse()] });
      const repo = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl);

      const out = await repo.getAccountsBalances({
        network: 'mainnet',
        accountHashes: ['a'.repeat(64)],
      });
      expect(Object.values(out)).toHaveLength(1);
    });
  });

  describe('resolveAccountFromCsprName', () => {
    it('returns null when 404', async () => {
      const http = createMockHttpProvider();
      http.get.mockRejectedValueOnce(new HttpClientNotFoundError('not found'));
      const repo = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl);

      expect(await repo.resolveAccountFromCsprName('foo.cspr', 'mainnet')).toBeNull();
    });

    it('returns DTO when not expired', async () => {
      const http = createMockHttpProvider();
      http.get.mockResolvedValueOnce({
        data: {
          name: 'foo.cspr',
          expires_at: '2099-01-01T00:00:00.000Z',
          resolved_public_key: makeFakePublicKey(),
          resolved_hash: getAccountHashFromPublicKey(makeFakePublicKey()),
          account_info: null,
          centralized_account_info: null,
        },
      });
      const repo = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl);

      const out = await repo.resolveAccountFromCsprName('foo.cspr', 'mainnet');
      expect(out!.publicKey).toBe(makeFakePublicKey());
    });

    it('reports a resolved public key that does not hash to the resolved account hash', async () => {
      const http = createMockHttpProvider();
      http.get.mockResolvedValueOnce({
        data: {
          name: 'foo.cspr',
          expires_at: '2099-01-01T00:00:00.000Z',
          resolved_public_key: makeFakePublicKey(),
          resolved_hash: 'ab'.repeat(32),
          account_info: null,
          centralized_account_info: null,
        },
      });
      const logger = makeLogger();
      const repo = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl, logger);

      const out = await repo.resolveAccountFromCsprName('foo.cspr', 'mainnet');

      expect(out!.publicKey).toBe('');
      expect(logger.reportError).toHaveBeenCalledTimes(1);
      expect(String(logger.reportError.mock.calls[0][0])).toContain('ab'.repeat(32));
    });

    it('returns null for expired resolution', async () => {
      const http = createMockHttpProvider();
      http.get.mockResolvedValueOnce({
        data: {
          name: 'foo.cspr',
          expires_at: '2000-01-01T00:00:00.000Z',
          resolved_public_key: 'pk',
          resolved_hash: 'h',
        },
      });
      const repo = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl);

      const out = await repo.resolveAccountFromCsprName('foo.cspr', 'mainnet');
      expect(out).toBeNull();
    });
  });

  describe('getAccountInfoFromTransactionsFeed', () => {
    it('returns empty for empty feed', async () => {
      const repo = new AccountInfoRepository(createMockHttpProvider(), CasperWalletApiByNetworkUrl);
      const out = await repo.getAccountInfoFromTransactionsFeed([], 'mainnet');
      expect(out).toEqual({});
    });
  });

  describe('network-scoped cache', () => {
    const H = 'c'.repeat(64);
    const record = (csprName: string) =>
      makeAccountsInfoResponse({ account_hash: H, cspr_name: csprName });

    it('fetches a hash on testnet that is cached for mainnet and does not serve the mainnet record', async () => {
      const http = createMockHttpProvider();
      http.post
        .mockResolvedValueOnce({ data: [record('main.cspr')] })
        .mockResolvedValueOnce({ data: [] });
      const repo = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl);

      await repo.getAccountsInfo({ network: 'mainnet', accountHashes: [H] });
      const out = await repo.getAccountsInfo({ network: 'testnet', accountHashes: [H] });

      expect(http.post).toHaveBeenLastCalledWith(
        expect.objectContaining({ data: { account_hashes: [H] } }),
      );
      expect(out[H]).toBeUndefined();
    });

    it('serves a hash from the cache on the network it was fetched on', async () => {
      const http = createMockHttpProvider();
      http.post
        .mockResolvedValueOnce({ data: [record('main.cspr')] })
        .mockResolvedValueOnce({ data: [] });
      const repo = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl);

      await repo.getAccountsInfo({ network: 'mainnet', accountHashes: [H] });
      const out = await repo.getAccountsInfo({ network: 'mainnet', accountHashes: [H] });

      expect(http.post).toHaveBeenLastCalledWith(
        expect.objectContaining({ data: { account_hashes: [] } }),
      );
      expect(out[H].csprName).toBe('main.cspr');
    });

    it('getAccountsInfoMapCache returns only the given network entries', async () => {
      const http = createMockHttpProvider();
      http.post
        .mockResolvedValueOnce({ data: [record('main.cspr')] })
        .mockResolvedValueOnce({ data: [record('test.cspr')] });
      const repo = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl);

      await repo.getAccountsInfo({ network: 'mainnet', accountHashes: [H] });
      await repo.getAccountsInfo({ network: 'testnet', accountHashes: [H] });

      expect(repo.getAccountsInfoMapCache('mainnet')[H].csprName).toBe('main.cspr');
      expect(repo.getAccountsInfoMapCache('testnet')[H].csprName).toBe('test.cspr');
      expect(repo.getAccountsInfoMapCache('devnet')).toEqual({});
    });

    it('caches transactions-feed account info under the feed network only', async () => {
      const repo = new AccountInfoRepository(createMockHttpProvider(), CasperWalletApiByNetworkUrl);
      const item = {
        caller_hash: H,
        caller_cspr_name: 'feed.cspr',
      } as unknown as ICloudTransactionFeedItem;

      await repo.getAccountInfoFromTransactionsFeed([item], 'testnet');

      expect(repo.getAccountsInfoMapCache('testnet')[H].csprName).toBe('feed.cspr');
      expect(repo.getAccountsInfoMapCache('mainnet')[H]).toBeUndefined();
    });

    it('deprecated accountsInfoMapCache keys by hash with the most recently used network winning', async () => {
      const http = createMockHttpProvider();
      http.post
        .mockResolvedValueOnce({ data: [record('main.cspr')] })
        .mockResolvedValueOnce({ data: [record('test.cspr')] });
      const repo = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl);

      await repo.getAccountsInfo({ network: 'mainnet', accountHashes: [H] });
      await repo.getAccountsInfo({ network: 'testnet', accountHashes: [H] });

      expect(Object.keys(repo.accountsInfoMapCache)).toEqual([H]);
      expect(repo.accountsInfoMapCache[H].csprName).toBe('test.cspr');
    });
  });
});
