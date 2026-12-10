import { DeploysRepository } from './index';
import { AccountInfoRepository } from '../accountInfo';
import {
  createMockHttpProvider,
  makeAccountsInfoResponse,
  makeCloudDeploy,
} from '../../../__test-utils__';
import { getAccountHashFromPublicKey } from '../../../utils/casperSdk/accountHash';
import type { ExtendedCloudDeploy } from './types';
import {
  CasperWalletApiByNetworkUrl,
  DeploysError,
  EMPTY_PAGINATED_RESPONSE,
  HttpClientNotFoundError,
} from '../../../domain';

const PUBLIC_KEY = '0106956df3aba7115e28271d053205ec7f33cab259f8e2da2f38150f0ece65a2a8';

const buildRepo = () => {
  const http = createMockHttpProvider();
  const accountInfoRepository = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl);
  // No-op the AccountInfo network call by stubbing its public method.
  jest.spyOn(accountInfoRepository, 'getAccountsInfo').mockResolvedValue({});
  jest.spyOn(accountInfoRepository, 'getAccountInfoFromTransactionsFeed').mockResolvedValue({});
  const repo = new DeploysRepository(http, accountInfoRepository, CasperWalletApiByNetworkUrl);
  return { http, repo, accountInfoRepository };
};

describe('DeploysRepository', () => {
  describe('getDeploys', () => {
    it('returns mapped deploys with paging', async () => {
      const { http, repo } = buildRepo();
      http.get.mockResolvedValueOnce({
        item_count: 1,
        page_count: 1,
        pages: [],
        data: [makeCloudDeploy()],
      });

      const out = await repo.getDeploys({
        network: 'mainnet',
        activePublicKey: PUBLIC_KEY,
        page: 1,
      });
      expect(out.data).toHaveLength(1);
      expect(http.get).toHaveBeenCalledTimes(1);
    });

    it('returns empty paginated response on empty API result', async () => {
      const { http, repo } = buildRepo();
      http.get.mockResolvedValueOnce(undefined);
      const out = await repo.getDeploys({
        network: 'mainnet',
        activePublicKey: PUBLIC_KEY,
        page: 1,
      });
      expect(out).toEqual(EMPTY_PAGINATED_RESPONSE);
    });

    it('wraps errors', async () => {
      const { http, repo } = buildRepo();
      http.get.mockRejectedValueOnce(new Error('boom'));
      await expect(
        repo.getDeploys({ network: 'mainnet', activePublicKey: PUBLIC_KEY, page: 1 }),
      ).rejects.toBeInstanceOf(DeploysError);
    });
  });

  describe('getSingleDeploy', () => {
    it('returns null when 404', async () => {
      const { http, repo } = buildRepo();
      http.get.mockRejectedValueOnce(new HttpClientNotFoundError('not found'));
      const out = await repo.getSingleDeploy({
        deployHash: 'd'.repeat(64),
        network: 'mainnet',
        activePublicKey: PUBLIC_KEY,
      });
      expect(out).toBeNull();
    });

    it('returns a processed deploy for a single hit', async () => {
      const { http, repo } = buildRepo();
      http.get.mockResolvedValueOnce({ data: makeCloudDeploy() });
      const out = await repo.getSingleDeploy({
        deployHash: 'd'.repeat(64),
        network: 'mainnet',
        activePublicKey: PUBLIC_KEY,
      });
      expect(out).toBeDefined();
      expect(out!.deployHash).toBe('d'.repeat(64));
    });
  });

  describe('getTransactionsFeed', () => {
    it('returns mapped deploys', async () => {
      const { http, repo } = buildRepo();
      http.get.mockResolvedValueOnce({
        item_count: 1,
        page_count: 1,
        pages: [],
        data: [makeCloudDeploy()],
      });
      const out = await repo.getTransactionsFeed({
        network: 'mainnet',
        activePublicKey: PUBLIC_KEY,
        page: 1,
      });
      expect(out.data).toHaveLength(1);
    });

    it('handles a null data response gracefully', async () => {
      const { http, repo } = buildRepo();
      http.get.mockResolvedValueOnce({
        item_count: 0,
        page_count: 0,
        pages: [],
        data: null,
      });
      const out = await repo.getTransactionsFeed({
        network: 'mainnet',
        activePublicKey: PUBLIC_KEY,
        page: 1,
      });
      expect(out.data).toEqual([]);
    });
  });

  describe('getCsprTransferDeploys / getCep18TransferDeploys', () => {
    it('returns empty paginated response when API returns nothing for transfers', async () => {
      const { http, repo } = buildRepo();
      http.get.mockResolvedValueOnce(undefined);
      expect(
        await repo.getCsprTransferDeploys({
          network: 'mainnet',
          activePublicKey: PUBLIC_KEY,
          page: 1,
        }),
      ).toEqual(EMPTY_PAGINATED_RESPONSE);
    });

    it('returns empty paginated response when API returns nothing for cep18 transfers', async () => {
      const { http, repo } = buildRepo();
      http.get.mockResolvedValueOnce(undefined);
      expect(
        await repo.getCep18TransferDeploys({
          network: 'mainnet',
          activePublicKey: PUBLIC_KEY,
          page: 1,
        }),
      ).toEqual(EMPTY_PAGINATED_RESPONSE);
    });
  });

  describe('withProxyHeader', () => {
    const params = {
      network: 'mainnet',
      activePublicKey: PUBLIC_KEY,
      page: 1,
      withProxyHeader: false,
    } as const;
    const emptyPage = { item_count: 0, page_count: 0, pages: [], data: [] };

    const cases: [string, unknown, (repo: DeploysRepository) => Promise<unknown>][] = [
      ['getDeploys', emptyPage, repo => repo.getDeploys(params)],
      ['getCsprTransferDeploys', emptyPage, repo => repo.getCsprTransferDeploys(params)],
      ['getCep18TransferDeploys', emptyPage, repo => repo.getCep18TransferDeploys(params)],
      ['getTransactionsFeed', emptyPage, repo => repo.getTransactionsFeed(params)],
      [
        'getSingleDeploy',
        { data: makeCloudDeploy() },
        repo => repo.getSingleDeploy({ ...params, deployHash: 'd'.repeat(64) }),
      ],
    ];

    it.each(cases)('%s keeps the header off the nested accounts lookup', async (_, resp, call) => {
      const { http, repo, accountInfoRepository } = buildRepo();
      http.get.mockResolvedValue(resp);

      await call(repo);

      expect(http.get).toHaveBeenCalledWith(
        expect.not.objectContaining({ headers: expect.anything() }),
      );
      expect(accountInfoRepository.getAccountsInfo).toHaveBeenCalledWith(
        expect.objectContaining({ withProxyHeader: false }),
      );
    });
  });
});

describe('account-info cache network', () => {
  const page = { item_count: 0, page_count: 0, pages: [], data: [] };
  const spyCache = (accountInfoRepository: AccountInfoRepository) => ({
    scoped: jest.spyOn(accountInfoRepository, 'getAccountsInfoMapCache').mockReturnValue({}),
    deprecated: jest.spyOn(accountInfoRepository, 'accountsInfoMapCache', 'get'),
  });
  const params = { network: 'testnet' as const, activePublicKey: PUBLIC_KEY, page: 1 };

  it.each([
    ['getDeploys', (r: DeploysRepository) => r.getDeploys(params)],
    ['getCsprTransferDeploys', (r: DeploysRepository) => r.getCsprTransferDeploys(params)],
    ['getCep18TransferDeploys', (r: DeploysRepository) => r.getCep18TransferDeploys(params)],
    ['getTransactionsFeed', (r: DeploysRepository) => r.getTransactionsFeed(params)],
  ])('%s reads the account-info cache of the request network', async (_, call) => {
    const { http, repo, accountInfoRepository } = buildRepo();
    http.get.mockResolvedValueOnce(page);
    const { scoped, deprecated } = spyCache(accountInfoRepository);

    await call(repo);

    expect(scoped).toHaveBeenCalledWith('testnet');
    expect(deprecated).not.toHaveBeenCalled();
  });

  it('getSingleDeploy reads the account-info cache of the request network after the feed enrichment', async () => {
    const { http, repo, accountInfoRepository } = buildRepo();
    http.get.mockResolvedValueOnce({ data: makeCloudDeploy() });
    const { scoped, deprecated } = spyCache(accountInfoRepository);
    const feed = jest.mocked(accountInfoRepository.getAccountInfoFromTransactionsFeed);

    await repo.getSingleDeploy({ ...params, deployHash: 'd'.repeat(64) });

    expect(scoped).toHaveBeenCalledWith('testnet');
    expect(deprecated).not.toHaveBeenCalled();
    expect(feed.mock.invocationCallOrder[0]).toBeLessThan(scoped.mock.invocationCallOrder[0]);
  });

  it.each([
    ['getDeploys', (r: DeploysRepository) => r.getDeploys(params)],
    ['getCsprTransferDeploys', (r: DeploysRepository) => r.getCsprTransferDeploys(params)],
    ['getCep18TransferDeploys', (r: DeploysRepository) => r.getCep18TransferDeploys(params)],
  ])('%s reads the account-info cache after getAccountsInfo', async (_, call) => {
    const { http, repo, accountInfoRepository } = buildRepo();
    http.get.mockResolvedValueOnce(page);
    const { scoped } = spyCache(accountInfoRepository);
    const fetch = jest.mocked(accountInfoRepository.getAccountsInfo);

    await call(repo);

    expect(fetch.mock.invocationCallOrder[0]).toBeLessThan(scoped.mock.invocationCallOrder[0]);
  });

  describe('with a real account-info repository', () => {
    const callerHash = getAccountHashFromPublicKey(PUBLIC_KEY);
    const feedItem = makeCloudDeploy({
      caller_public_key: PUBLIC_KEY,
      caller_hash: callerHash,
      caller_cspr_name: 'test.cspr',
    } as Partial<ExtendedCloudDeploy>);

    const buildWarmRepo = async () => {
      const http = createMockHttpProvider();
      const accountInfoRepository = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl);
      const repo = new DeploysRepository(http, accountInfoRepository, CasperWalletApiByNetworkUrl);
      http.post
        .mockResolvedValueOnce({
          data: [makeAccountsInfoResponse({ account_hash: callerHash, cspr_name: 'main.cspr' })],
        })
        .mockResolvedValue({ data: [] });
      await accountInfoRepository.getAccountsInfo({
        network: 'mainnet',
        accountHashes: [callerHash],
      });
      return { http, repo };
    };

    it('getTransactionsFeed shows the caller info the feed returned for the request network', async () => {
      const { http, repo } = await buildWarmRepo();
      http.get.mockResolvedValueOnce({ ...page, item_count: 1, data: [feedItem] });

      const out = await repo.getTransactionsFeed(params);

      expect(out.data[0].callerAccountInfo?.csprName).toBe('test.cspr');
    });

    it('getSingleDeploy shows the caller info the feed returned for the request network', async () => {
      const { http, repo } = await buildWarmRepo();
      http.get.mockResolvedValueOnce({ data: feedItem });

      const out = await repo.getSingleDeploy({ ...params, deployHash: 'd'.repeat(64) });

      expect(out?.callerAccountInfo?.csprName).toBe('test.cspr');
    });
  });

  it('getTransactionsFeed reads the account-info cache after the feed enrichment', async () => {
    const { http, repo, accountInfoRepository } = buildRepo();
    http.get.mockResolvedValueOnce(page);
    const { scoped } = spyCache(accountInfoRepository);
    const feed = jest.mocked(accountInfoRepository.getAccountInfoFromTransactionsFeed);

    await repo.getTransactionsFeed(params);

    expect(feed.mock.invocationCallOrder[0]).toBeLessThan(scoped.mock.invocationCallOrder[0]);
  });
});
