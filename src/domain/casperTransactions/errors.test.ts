import {
  AlreadySignedError,
  CasperTransactionsError,
  EmptySignatureError,
  FallbackDeployMismatchError,
  isCasperTransactionsError,
  KeyPairMismatchError,
  TransferDecimalsError,
  TransferEntryPointError,
} from './errors';

describe('CasperTransactionsError', () => {
  it('wraps an Error preserving message and stack, traceable by default', () => {
    const inner = new Error('boom');
    const err = new CasperTransactionsError(inner, 'signMessage');
    expect(err.message).toBe('boom');
    expect(err.type).toBe('signMessage');
    expect(err.name).toBe('CasperTransactionsError');
    expect(err.traceable).toBe(true);
    expect(err.stack).toBe(inner.stack);
  });

  it('stringifies non-Error input', () => {
    const err = new CasperTransactionsError({ a: 1 }, 'sendTokenTransfer');
    expect(err.message).toBe('{"a":1}');
    expect(err.traceable).toBe(true);
  });

  it('propagates traceable=false from domain errors', () => {
    const inner = Object.assign(new Error('x'), { type: 't', traceable: false });
    const err = new CasperTransactionsError(inner, 'signTransaction');
    expect(err.traceable).toBe(false);
  });

  it('guard matches only CasperTransactionsError', () => {
    expect(
      isCasperTransactionsError(new CasperTransactionsError(new Error('x'), 'signature')),
    ).toBe(true);
    expect(isCasperTransactionsError(new Error('x'))).toBe(false);
    expect(isCasperTransactionsError(null)).toBe(false);
  });

  it('subclasses carry mobile-compatible message keys', () => {
    expect(new AlreadySignedError().message).toBe('errors:already-signed');
    expect(new EmptySignatureError().message).toBe('errors:empty-signature');
    expect(new AlreadySignedError().type).toBe('signature');
  });

  it('keeps the source error by reference', () => {
    const inner = new Error('boom');

    expect(new CasperTransactionsError(inner, 'sendSignedTransaction').sourceError).toBe(inner);
  });

  it('keeps type and traceable defined on every subclass', () => {
    for (const err of [
      new AlreadySignedError(),
      new EmptySignatureError(),
      new KeyPairMismatchError(),
    ]) {
      expect(err.type).toBe('signature');
      expect(err.traceable).toBeDefined();
    }
  });

  it('subclasses keep their exact message keys', () => {
    expect(new KeyPairMismatchError().message).toBe('errors:key-pair-mismatch');
  });
});

describe('TransferEntryPointError', () => {
  it.each([
    ['callerEntryPoint', 'errors:caller-entry-point'],
    ['unverifiedEntryPoint', 'errors:unverified-entry-point'],
  ] as const)('carries %s with its message key', (reason, message) => {
    const error = new TransferEntryPointError(reason, 'sendNftTransfer');

    expect(error).toBeInstanceOf(CasperTransactionsError);
    expect(isCasperTransactionsError(error)).toBe(true);
    expect(error).toMatchObject({ reason, type: 'sendNftTransfer', message });
  });
});

describe('TransferDecimalsError', () => {
  it.each([
    ['decimalsMismatch', 10, 9, 'errors:token-decimals-mismatch'],
    ['unverifiedDecimals', 9, null, 'errors:unverified-token-decimals'],
  ] as const)(
    'carries %s with its message key',
    (reason, apiDecimals, onChainDecimals, message) => {
      const error = new TransferDecimalsError(reason, apiDecimals, onChainDecimals);

      expect(error).toBeInstanceOf(CasperTransactionsError);
      expect(isCasperTransactionsError(error)).toBe(true);
      expect(error).toMatchObject({
        reason,
        apiDecimals,
        onChainDecimals,
        type: 'sendTokenTransfer',
        message,
      });
    },
  );
});

describe('FallbackDeployMismatchError', () => {
  it('is a signature-type CasperTransactionsError naming the field', () => {
    const error = new FallbackDeployMismatchError('gasPrice');

    expect(error).toBeInstanceOf(CasperTransactionsError);
    expect(isCasperTransactionsError(error)).toBe(true);
    expect(error.type).toBe('signature');
    expect(error.message).toBe('errors:fallback-deploy-mismatch');
    expect(error.field).toBe('gasPrice');
  });
});
