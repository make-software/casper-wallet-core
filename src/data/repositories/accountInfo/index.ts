import { LRUCache } from 'lru-cache';
import deepmerge from 'deepmerge';
import {
  CSPR_API_PROXY_HEADERS,
  isAccountInfoError,
  AccountInfoError,
  IAccountInfoRepository,
  IAccountInfo,
  DataResponse,
  IGetAccountsInfoParams,
  HttpClientNotFoundError,
  ICsprBalance,
  IGetAccountsBalancesParams,
  CasperNetwork,
} from '../../../domain';
import type { IHttpDataProvider, ILogger } from '../../../domain';
import { AccountsInfoDto } from '../../dto/accountInfo';
import { CsprBalanceDto } from '../../dto/tokens';
import { ICloudResolveFromCsprNameResponse, IGetAccountsInfoResponse } from './types';

import { isExpired } from '../../../utils/date';
import { Maybe } from '../../../typings';
import { IGetCsprBalanceResponse } from '../tokens';
import { ICloudTransactionFeedItem } from '../deploys';

export * from './types';

type AccountInfoCacheKey = `${CasperNetwork}:${string}`;

export class AccountInfoRepository implements IAccountInfoRepository {
  constructor(
    private _httpProvider: IHttpDataProvider,
    private _casperWalletApiUrl: Record<CasperNetwork, string>,
    private _log?: ILogger,
  ) {}

  private _accountsInfoMapCache = new LRUCache<AccountInfoCacheKey, IAccountInfo>({
    max: 1000,
    ttl: 1000 * 60 * 10,
  });

  /** @deprecated Use `getAccountsInfoMapCache(network)`. */
  get accountsInfoMapCache(): Record<string, IAccountInfo> {
    return Object.fromEntries(
      [...this._accountsInfoMapCache.entries()]
        .reverse()
        .map(([key, info]) => [this._parseCacheKey(key).accountHash, info]),
    );
  }

  getAccountsInfoMapCache(network: CasperNetwork): Record<string, IAccountInfo> {
    return Object.fromEntries(
      [...this._accountsInfoMapCache.entries()]
        .map(([key, info]) => ({ ...this._parseCacheKey(key), info }))
        .filter(entry => entry.network === network)
        .map(({ accountHash, info }) => [accountHash, info]),
    );
  }

  private _cacheKey(network: CasperNetwork, accountHash: string): AccountInfoCacheKey {
    return `${network}:${accountHash}`;
  }

  private _parseCacheKey(key: AccountInfoCacheKey) {
    const separator = key.indexOf(':');

    return {
      network: key.slice(0, separator) as CasperNetwork,
      accountHash: key.slice(separator + 1),
    };
  }

  async getAccountsInfo({
    network,
    accountHashes,
    withProxyHeader = true,
  }: IGetAccountsInfoParams): Promise<Record<string, IAccountInfo>> {
    try {
      const accountsHashesForFetch = accountHashes.filter(
        hash => !this._accountsInfoMapCache.has(this._cacheKey(network, hash)),
      );

      const resp = await this._httpProvider.post<DataResponse<IGetAccountsInfoResponse[]>>({
        url: `${this._casperWalletApiUrl[network]}/accounts?includes=account_info,centralized_account_info,cspr_name`,
        data: {
          account_hashes: accountsHashesForFetch,
        },
        ...(withProxyHeader ? { headers: CSPR_API_PROXY_HEADERS } : {}),
        errorType: 'getAccountsInfo',
      });

      const remoteAccountsInfo =
        resp?.data
          .map(acc =>
            this._reportDroppedPublicKey(
              acc.public_key,
              AccountsInfoDto.fromGetAccountsInfoResponse(network, acc),
              'getAccountsInfo',
            ),
          )
          .reduce<Record<string, IAccountInfo>>(
            (acc, cur) => ({
              ...acc,
              [cur.accountHash]: cur,
            }),
            {},
          ) ?? {};

      Object.entries(remoteAccountsInfo).forEach(([key, accInfo]) => {
        const cacheKey = this._cacheKey(network, key);
        const existing = this._accountsInfoMapCache.get(cacheKey);
        this._accountsInfoMapCache.set(cacheKey, existing ? deepmerge(existing, accInfo) : accInfo);
      });

      return accountHashes.reduce<Record<string, IAccountInfo>>(
        (acc, hash) => ({
          ...acc,
          [hash]:
            remoteAccountsInfo[hash] ??
            this._accountsInfoMapCache.get(this._cacheKey(network, hash)),
        }),
        {},
      );
    } catch (e) {
      this._processError(e, 'getAccountsInfo');
    }
  }

  async getAccountsBalances({
    network,
    accountHashes,
    withProxyHeader = true,
    withDelegationBalances = false,
  }: IGetAccountsBalancesParams): Promise<Record<string, ICsprBalance>> {
    try {
      const resp = await this._httpProvider.post<DataResponse<IGetCsprBalanceResponse[]>>({
        url: `${this._casperWalletApiUrl[network]}/accounts${withDelegationBalances ? '?includes=delegated_balance,undelegating_balance' : ''}`,
        data: {
          account_hashes: accountHashes,
        },
        ...(withProxyHeader ? { headers: CSPR_API_PROXY_HEADERS } : {}),
        errorType: 'getAccountsBalances',
      });

      return (
        resp?.data
          .map(acc => new CsprBalanceDto(acc))
          .reduce<Record<string, ICsprBalance>>(
            (acc, cur) => ({
              ...acc,
              [cur.accountHash]: cur,
            }),
            {},
          ) ?? {}
      );
    } catch (e) {
      this._processError(e, 'getAccountsBalances');
    }
  }

  async resolveAccountFromCsprName(
    csprName: string,
    network: CasperNetwork,
    withProxyHeader = true,
  ): Promise<Maybe<IAccountInfo>> {
    try {
      const resp = await this._httpProvider.get<DataResponse<ICloudResolveFromCsprNameResponse>>({
        url: `${this._casperWalletApiUrl[network]}/cspr-name-resolutions/${csprName}`,
        params: {
          includes: 'resolved_public_key,account_info,centralized_account_info',
        },
        ...(withProxyHeader ? { headers: CSPR_API_PROXY_HEADERS } : {}),
        errorType: 'resolveAccountFromCsprName',
      });

      return isExpired(resp?.data?.expires_at)
        ? null
        : this._reportDroppedPublicKey(
            resp?.data?.resolved_public_key,
            AccountsInfoDto.fromCsprNameResolution(network, resp?.data),
            'resolveAccountFromCsprName',
          );
    } catch (e) {
      if (e instanceof HttpClientNotFoundError) {
        return null;
      }

      this._processError(e, 'resolveAccountFromCsprName');
    }
  }

  getAccountInfoFromTransactionsFeed = async (
    resp: ICloudTransactionFeedItem[],
    network: CasperNetwork,
  ) => {
    const remoteCallerAccountsInfo =
      resp
        ?.map(acc => AccountsInfoDto.fromTransactionFeedCaller(network, acc))
        .reduce<Record<string, IAccountInfo>>(
          (acc, cur) => ({
            ...acc,
            [cur.accountHash]: cur,
          }),
          {},
        ) ?? {};

    const remoteResultsAccountsInfo =
      resp
        ?.map(acc => {
          const transfersInfo =
            acc.transfers
              ?.map(tr => AccountsInfoDto.fromTransactionTransferResult(network, tr))
              .flat() ?? [];
          const ftActionsInfo =
            acc.ft_token_actions
              ?.map(tr => AccountsInfoDto.fromTransactionActionResults(network, tr))
              .flat() ?? [];
          const nftActionsInfo =
            acc.nft_token_actions
              ?.map(tr => AccountsInfoDto.fromTransactionActionResults(network, tr))
              .flat() ?? [];

          return [...transfersInfo, ...ftActionsInfo, ...nftActionsInfo];
        })
        .flat()
        .reduce<Record<string, IAccountInfo>>(
          (acc, cur) => ({
            ...acc,
            [cur.accountHash]: cur,
          }),
          {},
        ) ?? {};

    const remoteAccountsInfo = { ...remoteCallerAccountsInfo, ...remoteResultsAccountsInfo };

    Object.entries(remoteAccountsInfo).forEach(([key, accInfo]) => {
      const cacheKey = this._cacheKey(network, key);
      const existing = this._accountsInfoMapCache.get(cacheKey);
      this._accountsInfoMapCache.set(cacheKey, existing ? deepmerge(existing, accInfo) : accInfo);
    });

    return remoteAccountsInfo;
  };

  private _reportDroppedPublicKey(
    apiPublicKey: Maybe<string> | undefined,
    accountInfo: AccountsInfoDto,
    source: string,
  ): AccountsInfoDto {
    if (apiPublicKey && !accountInfo.publicKey) {
      this._log?.reportError(
        new Error(`API public key ${apiPublicKey} does not hash to ${accountInfo.accountHash}`),
        `AccountInfoRepository.${source}: dropped mismatched public key`,
      );
    }

    return accountInfo;
  }

  private _processError(e: unknown, type: keyof IAccountInfoRepository): never {
    if (isAccountInfoError(e)) {
      throw e;
    }

    throw new AccountInfoError(e, type);
  }
}
