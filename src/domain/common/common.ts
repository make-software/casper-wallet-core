export interface IEntity {
  readonly id: string;
}

export type CasperNetwork = 'mainnet' | 'testnet' | 'devnet' | 'integration';
export type Network = CasperNetwork;
export type AvailableLanguageTags = 'en';
export type SupportedFiatCurrencies = 'USD';

/**
 * Why a stored-contract call may run with the signer account's authority: its entry point is
 * `Caller` (`Session` in 1.x), or its type could not be read.
 */
export type EntryPointAuthorityReason = 'callerEntryPoint' | 'unverifiedEntryPoint';

export interface IContractInfo {
  contractHash: string;
  contactName: string;
  contractPackageHash: string;
  contractPackageName: string;
}
