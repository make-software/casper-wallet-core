import { IAccountInfo } from './entities';
import { CasperNetwork, Network } from '../common';
import { Maybe } from '../../typings';
import { ICsprBalance } from '../tokens';
// Type-only: `domain` must not link `data` at runtime — the data barrel reaches `casper-js-sdk`.
import type { ExtendedCloudDeploy, ICloudTransactionFeedItem } from '../../data/repositories';

export interface IGetAccountsInfoParams {
  accountHashes: string[];
  network: Network;
  withProxyHeader?: boolean;
}

export interface IAccountInfoRepository {
  /**
   * @deprecated Mixes networks: keyed by account hash only, the most recently used entry winning
   * when a hash is cached for several networks. Use `getAccountsInfoMapCache(network)`.
   */
  readonly accountsInfoMapCache: Record<string, IAccountInfo>;
  /** Account info cached for `network` by `getAccountsInfo` and `getAccountInfoFromTransactionsFeed`, keyed by account hash. */
  getAccountsInfoMapCache(network: CasperNetwork): Record<string, IAccountInfo>;
  /** Fetches the hashes not yet cached for `network` and caches the result for that network. */
  getAccountsInfo(params: IGetAccountsInfoParams): Promise<Record<string, IAccountInfo>>;
  resolveAccountFromCsprName(
    csprName: string,
    network: Network,
    withProxyHeader?: boolean,
  ): Promise<Maybe<IAccountInfo>>;
  getAccountsBalances(params: IGetAccountsBalancesParams): Promise<Record<string, ICsprBalance>>;
  getAccountInfoFromTransactionsFeed(
    resp: Array<ICloudTransactionFeedItem | ExtendedCloudDeploy>,
    network: CasperNetwork,
  ): Promise<Record<string, IAccountInfo>>;
}

export interface IGetAccountsBalancesParams extends IGetAccountsInfoParams {
  withDelegationBalances?: boolean;
}
