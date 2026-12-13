import {
  Cep18DecimalsReason,
  DomainError,
  EntryPointAuthorityReason,
  IDomainError,
} from '../common';
import { IDexContractRepository } from './repository';

export type DexErrorType = keyof IDexContractRepository;
export type IDexError = IDomainError<DexErrorType>;

export function isDexError(error: unknown | IDexError): error is IDexError {
  return error instanceof DexError && (<IDexError>error).name === 'DexRepositoryError';
}

export class DexError extends DomainError<DexErrorType> implements IDexError {
  constructor(error: Error | unknown, type: DexErrorType) {
    super(error, type, 'DexRepositoryError');
  }
}

/**
 * An approval would call an entry point that runs with the owner's authority (`Caller`, `Session`
 * in 1.x), or whose type the node's answer does not show. Raised before the transaction is
 * returned; an unreachable node fails the build with a plain {@link DexError} instead.
 */
export class ApprovalEntryPointError extends DexError {
  constructor(readonly reason: EntryPointAuthorityReason) {
    super(
      new Error(
        reason === 'callerEntryPoint'
          ? 'errors:caller-entry-point'
          : 'errors:unverified-entry-point',
      ),
      'buildApprovalTransaction',
    );
  }
}

/** {@link TransferDecimalsError} for a swap or approval token; an unreachable node throws a plain {@link DexError}. */
export class SwapDecimalsError extends DexError {
  constructor(
    readonly reason: Cep18DecimalsReason,
    readonly contractPackageHash: string,
    readonly apiDecimals: number,
    readonly onChainDecimals: number | null,
    type: 'buildApprovalTransaction' | 'buildSwapTransaction',
  ) {
    super(
      new Error(
        reason === 'decimalsMismatch'
          ? 'errors:token-decimals-mismatch'
          : 'errors:unverified-token-decimals',
      ),
      type,
    );
  }
}
