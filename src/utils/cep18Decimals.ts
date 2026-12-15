import type { IContractPackage } from '../domain/contractPackage';
import type { Maybe } from '../typings';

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

/** The decimals that scale a CEP-18 amount: `decimals` when trusted, otherwise 0 (raw units). */
export function getCep18ScalingDecimals(decimals: number): number {
  return getTrustedCep18Decimals({ decimals }) ?? 0;
}
