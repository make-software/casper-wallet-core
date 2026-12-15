import { IEntity, Network, SupportedFiatCurrencies } from '../common';
import { Maybe } from '../../typings';

export interface IToken extends IEntity {
  readonly contractPackageHash: string;
  readonly contractHash?: string;

  readonly name: string;
  readonly network: Network;
  readonly symbol: string;
  readonly decimals: number;
  readonly iconUrl: Maybe<string> | 'CSPR';

  readonly balance: string;
  /**
   * `balance` scaled by `decimals`; the unscaled `balance` when `decimals` is not an integer in
   * [0, 18]. The same rule scales swap amounts.
   */
  readonly decimalBalance: string;
  /** `decimalBalance`, formatted for display. */
  readonly formattedDecimalBalance: string;

  // is CSPR - for Casper Network
  readonly isNative: boolean;
}

export interface ITokenWithFiatBalance extends IToken {
  readonly fiatBalance: string;
  readonly formattedFiatBalance: string;
  readonly currency: SupportedFiatCurrencies;
  readonly fiatPrice: number;
  readonly marketDataProvider: Maybe<SupportedMarketDataProviders>;
  readonly marketDataProviderUrl: Maybe<string>;
}

export type SupportedMarketDataProviders = 'CsprTrade' | 'CoinGecko' | 'FriendlyMarket';

export interface ICsprBalance {
  readonly publicKey: string;
  readonly accountHash: string;

  readonly totalBalance: string;
  readonly totalDecimalBalance: string;
  readonly totalFormattedDecimalBalance: string;

  readonly liquidBalance: string;
  readonly liquidDecimalBalance: string;
  readonly liquidFormattedDecimalBalance: string;

  readonly delegatedBalance: string;
  readonly delegatedDecimalBalance: string;
  readonly delegatedFormattedDecimalBalance: string;

  readonly undelegatingBalance: string;
  readonly undelegatingDecimalBalance: string;
  readonly undelegatingFormattedDecimalBalance: string;
}

export interface ITokenFiatRate {
  readonly rate: number;
  readonly currency: SupportedFiatCurrencies;
}
