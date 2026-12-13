import {
  formatFiatBalance,
  formatTokenBalance,
  getAccountHashFromPublicKey,
  getContractNftUrl,
  getDecimalTokenBalance,
  isPublicKeyHash,
} from '../../utils';
import Decimal from 'decimal.js';
import {
  AccountKeyType,
  Cep18DecimalsReason,
  CEP_18_ACTION_ENTRY_POINTS,
  CSPR_COIN,
  IAccountInfo,
  IContractPackage,
  NFT_ACTION_ENTRY_POINTS,
  NftStandard,
  SupportedMarketDataProviders,
} from '../../domain';
import { Maybe } from '../../typings';
import type { ITokenMarketData } from '../repositories';

/** Highest API `decimals` applied when scaling a token amount, for display or signing. */
export const MAX_CEP18_DECIMALS = 18;

/**
 * `decimals` when they can scale a token amount or balance: an integer in
 * [0, MAX_CEP18_DECIMALS] not flagged unknown by `hasDecimals` (unchecked when omitted).
 * Otherwise null.
 */
export function getTrustedCep18Decimals(
  contractPackage: Maybe<Pick<IContractPackage, 'decimals' | 'hasDecimals'>>,
): Maybe<number> {
  const decimals = contractPackage?.decimals;

  if (
    contractPackage?.hasDecimals === false ||
    !Number.isInteger(decimals) ||
    (decimals as number) < 0 ||
    (decimals as number) > MAX_CEP18_DECIMALS
  ) {
    return null;
  }

  return decimals as number;
}

/** Why `onChainDecimals` refuse an amount scaled with `apiDecimals`; `null` when they agree and lie in [0, MAX_CEP18_DECIMALS]. */
export function getCep18DecimalsRefusal(
  apiDecimals: number,
  onChainDecimals: Maybe<number>,
): Cep18DecimalsReason | null {
  if (
    onChainDecimals == null ||
    !Number.isInteger(onChainDecimals) ||
    onChainDecimals < 0 ||
    onChainDecimals > MAX_CEP18_DECIMALS
  ) {
    return 'unverifiedDecimals';
  }

  return onChainDecimals === apiDecimals ? null : 'decimalsMismatch';
}

/** Amount fields of a signing-request action whose call carries no readable amount. */
export const UNKNOWN_AMOUNT = {
  amount: 'N/A',
  decimalAmount: 'N/A',
  formattedDecimalAmount: 'N/A',
  fiatAmount: '',
  isAmountUnknown: true,
} as const;

/** Amount fields of an action carrying a readable CSPR `amount` (motes). */
export function knownCsprAmount(amount: string, csprFiatRate?: string | number) {
  return {
    amount,
    decimalAmount: getDecimalTokenBalance(amount, CSPR_COIN.decimals),
    formattedDecimalAmount: formatTokenBalance(amount, CSPR_COIN.decimals),
    fiatAmount: getCsprFiatAmount(amount, csprFiatRate),
    isAmountUnknown: false,
  };
}

export function getCsprFiatAmount(amount: string | number, rate?: string | number) {
  const isZeroRate = Number(rate ?? 0) === 0;

  if (isZeroRate) {
    return '';
  }

  return formatFiatBalance(
    new Decimal(getDecimalTokenBalance(amount, CSPR_COIN.decimals)).mul(rate ?? 0).toFixed(),
    undefined,
    2,
  );
}

export function deriveKeyType(key?: Maybe<string>) {
  return isPublicKeyHash(key) ? 'publicKey' : 'accountHash';
}

export const getAccountInfoFromMap = (
  accountsInfoMap: Record<string, IAccountInfo>,
  hash: Maybe<string>,
  keyType?: Maybe<AccountKeyType>,
): Maybe<IAccountInfo> => {
  const h = getHashByType(hash, keyType);

  return (h && accountsInfoMap[h]) || null;
};

export enum ContractTypeId {
  System = 1,
  Cep18 = 2,
  CustomCep18 = 3,
  CEP47Nft = 4,
  CustomCEP47Nft = 5,
  DeFi = 6,
  CEP78Nft = 7,
  CustomCEP78Nft = 8,
  CSPRMarket = 9,
  CEP95NFT = 10,
}

export function getHashByType(hash: Maybe<string>, keyType?: Maybe<AccountKeyType>) {
  try {
    if (!hash) {
      return null;
    }

    if (keyType === 'publicKey') {
      return getAccountHashFromPublicKey(hash);
    } else if (keyType === 'accountHash') {
      return hash;
    }

    return null;
  } catch {
    return null;
  }
}

export function getNftTokenUrlsMap(
  tokenIds: string[],
  chainName: string,
  collectionHash: Maybe<string>,
) {
  return tokenIds.reduce<Record<string, Maybe<string>>>(
    (acc, id) => ({
      ...acc,
      [id]: getContractNftUrl(chainName, collectionHash, id),
    }),
    {},
  );
}

export function getMarketDataProviderUrl(
  marketDataProvider: Maybe<SupportedMarketDataProviders>,
  coingeckoId?: string | null,
  latestVersionContractHash?: string | null,
  contractPackageHash?: string | null,
) {
  switch (marketDataProvider) {
    case 'CsprTrade':
      return contractPackageHash
        ? `https://cspr.trade/token-details/${contractPackageHash}`
        : 'https://cspr.trade/';
    case 'CoinGecko':
      return coingeckoId ? `https://www.coingecko.com/en/coins/${coingeckoId}` : null;
    case 'FriendlyMarket':
      return latestVersionContractHash
        ? `https://www.friendly.market/swap/CSPR/${latestVersionContractHash}`
        : null;
    default:
      return null;
  }
}

export function isCep18Action(entryPointName: string, contractTypeId?: Maybe<number>): boolean {
  return (
    (contractTypeId === ContractTypeId.CustomCep18 || contractTypeId === ContractTypeId.Cep18) &&
    CEP_18_ACTION_ENTRY_POINTS.includes(entryPointName.toLowerCase())
  );
}

export function isNftAction(entryPointName: string, contractTypeId?: Maybe<number>): boolean {
  return (
    (contractTypeId === ContractTypeId.CEP78Nft ||
      contractTypeId === ContractTypeId.CEP47Nft ||
      contractTypeId === ContractTypeId.CustomCEP78Nft ||
      contractTypeId === ContractTypeId.CustomCEP47Nft) &&
    NFT_ACTION_ENTRY_POINTS.includes(entryPointName.toLowerCase())
  );
}

const NFT_STANDARD_BY_CONTRACT_TYPE: Partial<Record<number, NftStandard>> = {
  [ContractTypeId.CEP47Nft]: 'CEP47',
  [ContractTypeId.CustomCEP47Nft]: 'CEP47',
  [ContractTypeId.CEP78Nft]: 'CEP78',
  [ContractTypeId.CustomCEP78Nft]: 'CEP78',
  [ContractTypeId.CEP95NFT]: 'CEP95',
};

/** NFT standard of a contract type id, or null when the type is not an NFT contract. */
export function getNftStandard(contractTypeId?: Maybe<number>): Maybe<NftStandard> {
  return contractTypeId == null ? null : (NFT_STANDARD_BY_CONTRACT_TYPE[contractTypeId] ?? null);
}

/** Whether a signing request's call targets an NFT contract with an NFT entry point, CEP-95 included. */
export function isNftSignatureRequestAction(
  entryPointName: string,
  contractTypeId?: Maybe<number>,
): boolean {
  const entryPoint = entryPointName.toLowerCase();
  return (
    getNftStandard(contractTypeId) !== null &&
    (NFT_ACTION_ENTRY_POINTS.includes(entryPoint) || entryPoint === 'safe_transfer_from')
  );
}

export function getPreferredTokenMarketData(tokenMarketData?: ITokenMarketData[] | null) {
  if (!tokenMarketData || !tokenMarketData.length) {
    return null;
  }

  return [...tokenMarketData].sort((a, b) => a.dex_id - b.dex_id)?.[0];
}

export const dexIdToMarketDataProviderMap: Record<number, SupportedMarketDataProviders> = {
  1: 'CsprTrade',
  2: 'CoinGecko',
  3: 'FriendlyMarket',
};
