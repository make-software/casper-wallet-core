import {
  Cep18DecimalsReason,
  DomainError,
  EntryPointAuthorityReason,
  IDomainError,
} from '../common';
import type { ICasperTransactionsRepository } from './repository';

export type CasperTransactionsErrorType = keyof ICasperTransactionsRepository | 'signature';

export type ICasperTransactionsError = IDomainError<CasperTransactionsErrorType>;

export class CasperTransactionsError
  extends DomainError<CasperTransactionsErrorType>
  implements ICasperTransactionsError
{
  constructor(error: Error | unknown, type: CasperTransactionsErrorType) {
    super(error, type, 'CasperTransactionsError');
  }
}

export function isCasperTransactionsError(
  error: unknown | ICasperTransactionsError,
): error is ICasperTransactionsError {
  return error instanceof CasperTransactionsError && error.name === 'CasperTransactionsError';
}

export class AlreadySignedError extends CasperTransactionsError {
  constructor() {
    super(new Error('errors:already-signed'), 'signature');
  }
}

export class EmptySignatureError extends CasperTransactionsError {
  constructor() {
    super(new Error('errors:empty-signature'), 'signature');
  }
}

export type FallbackDeployMismatchField =
  | 'kind'
  | 'hash'
  | 'initiator'
  | 'chainName'
  | 'timestamp'
  | 'ttl'
  | 'scheduling'
  | 'gasPrice'
  | 'payment'
  | 'target'
  | 'entryPoint'
  | 'args';

/**
 * The legacy Deploy offered to an old Ledger app does not say what the TransactionV1 says;
 * `field` names the first difference. Raised before the device is asked to sign.
 */
export class FallbackDeployMismatchError extends CasperTransactionsError {
  constructor(readonly field: FallbackDeployMismatchField) {
    super(new Error('errors:fallback-deploy-mismatch'), 'signature');
  }
}

/**
 * The supplied `publicKeyHex` does not belong to the supplied secret key. Raised before signing:
 * the curve is taken from the public key, so a mismatched pair would be caught only by the node,
 * after the payment is committed.
 */
export class KeyPairMismatchError extends CasperTransactionsError {
  constructor() {
    super(new Error('errors:key-pair-mismatch'), 'signature');
  }
}

/**
 * A token or NFT transfer would call an entry point that runs with the sender's authority (`Caller`,
 * `Session` in 1.x), or whose type the node's answer does not show. Raised before signing; an
 * unreachable node fails the send with a plain {@link CasperTransactionsError} instead.
 */
export class TransferEntryPointError extends CasperTransactionsError {
  constructor(
    readonly reason: EntryPointAuthorityReason,
    type: 'sendTokenTransfer' | 'sendNftTransfer',
  ) {
    super(
      new Error(
        reason === 'callerEntryPoint'
          ? 'errors:caller-entry-point'
          : 'errors:unverified-entry-point',
      ),
      type,
    );
  }
}

/**
 * The token contract's on-chain `decimals` differ from the API's, or cannot be read as an integer
 * in [0, 18]. Raised before signing; an unreachable node throws a plain {@link CasperTransactionsError}.
 */
export class TransferDecimalsError extends CasperTransactionsError {
  constructor(
    readonly reason: Cep18DecimalsReason,
    readonly apiDecimals: number,
    readonly onChainDecimals: number | null,
  ) {
    super(
      new Error(
        reason === 'decimalsMismatch'
          ? 'errors:token-decimals-mismatch'
          : 'errors:unverified-token-decimals',
      ),
      'sendTokenTransfer',
    );
  }
}
