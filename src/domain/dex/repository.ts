import type { IBuiltDexTransaction } from './entities';

import type { CasperNetwork } from '../common/common';
import type { IDexTokenWithAmount, SwapQuoteType } from '../swap';

export interface IDexContractRepository {
  getAllowance(params: {
    network: CasperNetwork;
    contractPackageHash: string;
    publicKey: string;
    operatorContractPackageHash?: string;
  }): Promise<string>;
  checkApprovalRequired(params: {
    network: CasperNetwork;
    contractPackageHash: string;
    publicKey: string;
    requiredAmount: string;
  }): Promise<boolean>;
  getLatestBlockTime(params: { network: CasperNetwork }): Promise<number>;
  /**
   * Throws `ApprovalEntryPointError` when the token's `approve` runs with the owner's authority or
   * cannot be checked, and `SwapDecimalsError` when `decimals` is passed and differs from the
   * on-chain value or the chain's cannot be read; an unreachable node throws a plain `DexError`.
   */
  buildApprovalTransaction(params: IBuildApprovalParams): Promise<IBuiltDexTransaction>;
  /**
   * Sets the trade contract's allowance for this token back to zero. Refused like
   * {@link buildApprovalTransaction} on the entry point; its decimals are never checked.
   *
   * A swap approves a bounded amount and the unspent remainder stays granted afterwards, to a
   * contract package whose owner can upgrade the implementation behind it. Nothing revokes
   * automatically: this is a further signature and payment, and it forfeits the saving of a
   * still-sufficient allowance on the next swap. Read the standing amount with {@link getAllowance}.
   */
  buildRevokeApprovalTransaction(params: IBuildRevokeApprovalParams): Promise<IBuiltDexTransaction>;
  /**
   * Throws `SwapDecimalsError` when a token's API decimals differ from the on-chain value or it
   * cannot be read, or when a CSPR leg's decimals are not `CSPR_COIN.decimals`.
   */
  buildSwapTransaction(params: IBuildSwapParams): Promise<IBuiltDexTransaction>;
  buildWrapTransaction(params: IBuildWrapParams): Promise<IBuiltDexTransaction>;
  buildUnwrapTransaction(params: IBuildUnwrapParams): Promise<IBuiltDexTransaction>;
}

export interface IBuildWrapParams {
  network: CasperNetwork;
  publicKey: string;
  motesAmount: string; // native CSPR motes to wrap; minted 1:1 as WCSPR
  useTransactionV1: boolean;
}

export interface IBuildUnwrapParams {
  network: CasperNetwork;
  publicKey: string;
  rawAmount: string; // WCSPR units to burn (1:1 with motes at 9 decimals)
  useTransactionV1: boolean;
}

export interface IBuildApprovalParams {
  network: CasperNetwork;
  publicKey: string;
  contractPackageHash: string;
  amount: string; // raw motes/base units to approve
  /** The token's API `decimals` that `amount` was scaled with; when given, the build refuses unless the chain agrees. */
  decimals?: number;
  useTransactionV1: boolean;
}

export type IBuildRevokeApprovalParams = Omit<IBuildApprovalParams, 'amount' | 'decimals'>;

export interface IBuildSwapParams {
  network: CasperNetwork;
  publicKey: string;
  firstToken: IDexTokenWithAmount;
  secondToken: IDexTokenWithAmount;
  path: string[];
  quoteType: SwapQuoteType;
  slippage: number; // percent
  deadline: number; // minutes
  useTransactionV1: boolean;
}
