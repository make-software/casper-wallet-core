import { CasperNetwork, IAccountInfo } from '../../domain';
import type {
  DeployTransferResult,
  FTActionsResult,
  ICloudAccountInfoResult,
  ICloudResolveFromCsprNameResponse,
  ICloudTransactionFeedItem,
  IGetAccountsInfoResponse,
  NftCloudActionsResult,
} from '../repositories';
import { Maybe } from '../../typings';
import { getAccountHashFromPublicKey } from '../../utils/casperSdk/accountHash';
import { getBlockExplorerAccountUrl } from '../../utils/casperSdk/blockExplorer';

/**
 * Account info from the API. Factories that receive a public key and an account hash separately
 * drop a `publicKey` that does not hash to `accountHash`, since callers display it in place of
 * the account a transaction names.
 */
export class AccountsInfoDto implements IAccountInfo {
  constructor(info: IAccountInfo) {
    this.id = info.id;
    this.publicKey = info.publicKey;
    this.accountHash = info.accountHash;
    this.name = info.name;
    this.brandingLogo = info.brandingLogo;
    this.csprName = info.csprName;
    this.csprNameExpiresAt = info.csprNameExpiresAt;
    this.explorerLink = info.explorerLink;
  }

  readonly id: string;
  readonly publicKey: string;
  readonly accountHash: string;
  readonly name: string;
  readonly brandingLogo: Maybe<string>;
  readonly csprName: Maybe<string>;
  readonly csprNameExpiresAt: Maybe<string>;
  readonly explorerLink: Maybe<string>;

  static fromGetAccountsInfoResponse(
    network: CasperNetwork,
    result?: Partial<IGetAccountsInfoResponse>,
  ) {
    const accountHash = result?.account_hash ?? '';
    const publicKey = getMatchingPublicKey(result?.public_key, accountHash);

    return new AccountsInfoDto({
      publicKey,
      id: publicKey,
      accountHash,
      name: result?.account_info?.info?.owner?.name ?? result?.centralized_account_info?.name ?? '',
      brandingLogo:
        getLogoFromAccountInfo(result?.account_info) ??
        result?.centralized_account_info?.avatar_url ??
        null,
      csprName: result?.cspr_name ?? null,
      csprNameExpiresAt: null,
      explorerLink: getBlockExplorerAccountUrl(network, publicKey || accountHash),
    });
  }

  static fromCsprNameResolution(
    network: CasperNetwork,
    result?: Partial<ICloudResolveFromCsprNameResponse>,
  ) {
    const accountHash = result?.resolved_hash ?? '';
    const publicKey = getMatchingPublicKey(result?.resolved_public_key, accountHash);

    return new AccountsInfoDto({
      publicKey,
      id: publicKey,
      accountHash,
      name: result?.account_info?.info?.owner?.name ?? result?.centralized_account_info?.name ?? '',
      brandingLogo:
        getLogoFromAccountInfo(result?.account_info) ??
        result?.centralized_account_info?.avatar_url ??
        null,
      csprName: result?.name ?? null,
      csprNameExpiresAt: result?.expires_at ?? null,
      explorerLink: getBlockExplorerAccountUrl(network, publicKey || accountHash),
    });
  }

  static fromTransactionFeedCaller(network: CasperNetwork, result?: ICloudTransactionFeedItem) {
    const accountHash = result?.caller_hash ?? '';
    const publicKey = getMatchingPublicKey(result?.caller_public_key, accountHash);

    return new AccountsInfoDto({
      publicKey,
      id: publicKey,
      accountHash,
      name: result?.account_info?.info?.owner?.name ?? result?.centralized_account_info?.name ?? '',
      brandingLogo:
        getLogoFromAccountInfo(result?.account_info) ??
        result?.centralized_account_info?.avatar_url ??
        null,
      csprName: result?.caller_cspr_name ?? null,
      csprNameExpiresAt: null,
      explorerLink: getBlockExplorerAccountUrl(network, publicKey || accountHash),
    });
  }

  static fromTransactionTransferResult(network: CasperNetwork, result?: DeployTransferResult) {
    const fromPublicKey = result?.from_purse_public_key ?? '';
    const toPublicKey = result?.to_purse_public_key ?? '';
    const fromAccountHash = fromPublicKey ? getAccountHashFromPublicKey(fromPublicKey) : '';
    const toAccountHash = toPublicKey ? getAccountHashFromPublicKey(toPublicKey) : '';

    return [
      new AccountsInfoDto({
        publicKey: fromPublicKey,
        id: fromPublicKey,
        accountHash: fromAccountHash,
        name:
          result?.from_purse_account_info?.info?.owner?.name ??
          result?.from_purse_centralized_account_info?.name ??
          '',
        brandingLogo:
          getLogoFromAccountInfo(result?.from_purse_account_info) ??
          result?.from_purse_centralized_account_info?.avatar_url ??
          null,
        csprName: result?.from_purse_cspr_name ?? null,
        csprNameExpiresAt: null,
        explorerLink: getBlockExplorerAccountUrl(network, fromPublicKey || fromAccountHash),
      }),
      new AccountsInfoDto({
        publicKey: toPublicKey,
        id: toPublicKey,
        accountHash: toAccountHash,
        name:
          result?.to_purse_account_info?.info?.owner?.name ??
          result?.to_purse_centralized_account_info?.name ??
          '',
        brandingLogo:
          getLogoFromAccountInfo(result?.to_purse_account_info) ??
          result?.to_purse_centralized_account_info?.avatar_url ??
          null,
        csprName: result?.to_purse_cspr_name ?? null,
        csprNameExpiresAt: null,
        explorerLink: getBlockExplorerAccountUrl(network, toPublicKey || toAccountHash),
      }),
    ];
  }

  static fromTransactionActionResults(
    network: CasperNetwork,
    result?: FTActionsResult | NftCloudActionsResult,
  ) {
    const fromAccountHash = result?.from_hash ?? '';
    const toAccountHash = result?.to_hash ?? '';
    const fromPublicKey = getMatchingPublicKey(result?.from_public_key, fromAccountHash);
    const toPublicKey = getMatchingPublicKey(result?.to_public_key, toAccountHash);

    return [
      new AccountsInfoDto({
        publicKey: fromPublicKey,
        id: fromPublicKey,
        accountHash: fromAccountHash,
        name:
          result?.from_account_info?.info?.owner?.name ??
          result?.from_centralized_account_info?.name ??
          '',
        brandingLogo:
          getLogoFromAccountInfo(result?.from_account_info) ??
          result?.from_centralized_account_info?.avatar_url ??
          null,
        csprName: result?.from_cspr_name ?? null,
        csprNameExpiresAt: null,
        explorerLink: getBlockExplorerAccountUrl(network, fromPublicKey || fromAccountHash),
      }),
      new AccountsInfoDto({
        publicKey: toPublicKey,
        id: toPublicKey,
        accountHash: toAccountHash,
        name:
          result?.to_account_info?.info?.owner?.name ??
          result?.to_centralized_account_info?.name ??
          '',
        brandingLogo:
          getLogoFromAccountInfo(result?.to_account_info) ??
          result?.to_centralized_account_info?.avatar_url ??
          null,
        csprName: result?.to_cspr_name ?? null,
        csprNameExpiresAt: null,
        explorerLink: getBlockExplorerAccountUrl(network, toPublicKey || toAccountHash),
      }),
    ];
  }
}

function getLogoFromAccountInfo(accountInfo?: Partial<ICloudAccountInfoResult> | null) {
  const brandingLogoObj = accountInfo?.info?.owner?.branding?.logo;

  return brandingLogoObj?.png_256 ?? brandingLogoObj?.svg ?? brandingLogoObj?.png_1024;
}

/** `publicKey` when it hashes to `accountHash` (or either is absent); otherwise `''`. */
function getMatchingPublicKey(publicKey: Maybe<string> | undefined, accountHash: string): string {
  if (!publicKey || !accountHash) {
    return publicKey ?? '';
  }

  try {
    const expected = accountHash.toLowerCase().replace(/^account-hash-/, '');

    return getAccountHashFromPublicKey(publicKey) === expected ? publicKey : '';
  } catch {
    return '';
  }
}
