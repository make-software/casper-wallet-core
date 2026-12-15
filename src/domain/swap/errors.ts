import { DomainError, HttpError, IDomainError } from '../common';
import type { SwapQuoteType } from './entities';
import { ISwapRepository } from './repository';
import { Maybe } from '../../typings';

export type SwapErrorType = keyof ISwapRepository;
export type ISwapError = IDomainError<SwapErrorType> & {
  /** JSON envelope of the failed response, carried over from `HttpError` when there was one. */
  data?: Maybe<string>;
  status?: number;
};

export function isSwapError(error: unknown | ISwapError): error is ISwapError {
  return error instanceof SwapError && (<ISwapError>error).name === 'SwapRepositoryError';
}

export class SwapError extends DomainError<SwapErrorType> implements ISwapError {
  constructor(error: Error | unknown, type: keyof ISwapRepository) {
    super(error, type, 'SwapRepositoryError');

    // The trade API reports quote failures as a code in the response body
    // (`FetchQuoteErrorCodes`); keep the envelope so consumers can still read it after wrapping.
    if (error instanceof HttpError) {
      this.data = error.data;
      this.status = error.status;
    }
  }

  data?: Maybe<string>;
  status?: number;
}

/**
 * The trade API quoted a different exact-side amount (`amount_in` for ExactIn, `amount_out` for
 * ExactOut) than was requested. Thrown by `ISwapRepository.getQuote`; still an `ISwapError` of
 * type `'getQuote'`. Both amounts are raw base-unit strings.
 */
export class SwapQuoteMismatchError extends SwapError {
  constructor(
    readonly requestedAmount: string,
    readonly quotedAmount: string,
    readonly quoteType: SwapQuoteType,
  ) {
    super(
      new Error(
        `Quote exact-side amount ${quotedAmount} differs from requested ${requestedAmount}`,
      ),
      'getQuote',
    );
  }
}

export function isSwapQuoteMismatchError(error: unknown): error is SwapQuoteMismatchError {
  return error instanceof SwapQuoteMismatchError;
}
