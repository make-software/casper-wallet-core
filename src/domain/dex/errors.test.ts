import { DexError, isDexError, SwapDecimalsError } from './errors';

describe('SwapDecimalsError', () => {
  it.each([
    ['decimalsMismatch', 10, 9, 'errors:token-decimals-mismatch', 'buildSwapTransaction'],
    ['unverifiedDecimals', 9, null, 'errors:unverified-token-decimals', 'buildApprovalTransaction'],
  ] as const)(
    'carries %s with its message key',
    (reason, apiDecimals, onChainDecimals, message, type) => {
      const error = new SwapDecimalsError(reason, 'abc', apiDecimals, onChainDecimals, type);

      expect(error).toBeInstanceOf(DexError);
      expect(isDexError(error)).toBe(true);
      expect(error).toMatchObject({
        reason,
        contractPackageHash: 'abc',
        apiDecimals,
        onChainDecimals,
        type,
        message,
      });
    },
  );
});
