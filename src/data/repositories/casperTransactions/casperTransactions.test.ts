import {
  Conversions,
  EntryPointType,
  KeyAlgorithm,
  makeCsprTransferDeploy,
  PrivateKey,
  Transaction,
} from 'casper-js-sdk';
import {
  AuctionManagerEntryPointType,
  CasperNetwork,
  CasperTransactionsError,
  CSPR_COIN,
  FallbackDeployMismatchError,
  GrpcUrl,
  IBuiltDexTransaction,
  ICasperLedgerService,
  ICasperSigner,
  ILogger,
  INft,
  IToken,
  LedgerError,
  LedgerEventStatus,
  TransferDecimalsError,
  TransferEntryPointError,
} from '../../../domain';
import { TokenDto } from '../../dto/tokens';
import { createLedgerSigner, createPrivateKeySigner } from '../../signers';
import * as txBuildersModule from '../../../utils/casperSdk/tx-builders';
import * as entryPointTypeModule from '../../../utils/casperSdk/entry-point-type';
import { CasperTransactionsRepository } from './index';

const mockGetStatus = jest.fn();
const mockPutTransaction = jest.fn();
const mockPutDeploy = jest.fn();
const mockSetReferrer = jest.fn();
const mockSetCustomHeaders = jest.fn();
const mockHttpHandlerCtor = jest.fn();

jest.mock('casper-js-sdk', () => ({
  ...jest.requireActual('casper-js-sdk'),
  HttpHandler: class {
    constructor(...args: unknown[]) {
      mockHttpHandlerCtor(...args);
    }
    setReferrer = mockSetReferrer;
    setCustomHeaders = mockSetCustomHeaders;
  },
  RpcClient: class {
    getStatus = mockGetStatus;
    putTransaction = mockPutTransaction;
    putDeploy = mockPutDeploy;
  },
}));

const nodeStatus = (isoDate: string, apiVersion = '2.0.0') => ({
  apiVersion,
  lastProgress: { toDate: () => new Date(isoDate) },
});

const sender = PrivateKey.generate(KeyAlgorithm.ED25519).publicKey.toHex();
const recipient = PrivateKey.generate(KeyAlgorithm.SECP256K1).publicKey.toHex();
const newValidator = PrivateKey.generate(KeyAlgorithm.ED25519).publicKey.toHex();

const generateKeysFixture = () => {
  const pk = PrivateKey.generate(KeyAlgorithm.ED25519);
  return {
    publicKeyHex: pk.publicKey.toHex(),
    secretKeyBase64: Conversions.encodeBase64(pk.toBytes()),
  };
};

const deployFixture = () =>
  makeCsprTransferDeploy({
    chainName: 'casper-test',
    senderPublicKeyHex: sender,
    recipientPublicKeyHex: recipient,
    transferAmount: '2500000000',
    timestamp: '2026-01-01T00:00:00.000Z',
  });

const txFixture = () => Transaction.fromDeploy(deployFixture());

const makeFakeSigner = (publicKeyHex: string) => {
  const calls: { fallbackDeploy?: unknown }[] = [];
  const signer: ICasperSigner = {
    publicKeyHex,
    signTransaction: jest.fn(async () => ({
      signature: new Uint8Array([1]),
      signatureWithPrefix: new Uint8Array([2, 1]),
    })),
    getSignedTransaction: jest.fn(async (tx, options) => {
      calls.push({ fallbackDeploy: options?.fallbackDeploy });
      return tx;
    }),
    signMessage: jest.fn(async () => new Uint8Array([7])),
  };
  return { signer, calls };
};

const CONTRACT_PACKAGE_HASH = 'b2ec4f982efa8643c979cb3ab42ad1a18851c2e6f91804cd3e65c079679bdc59';

const cep18Token: IToken = {
  ...CSPR_COIN,
  id: 'cep18-token',
  contractPackageHash: CONTRACT_PACKAGE_HASH,
  contractHash: CONTRACT_PACKAGE_HASH,
  decimals: 6,
  symbol: 'CEP18',
  isNative: false,
};

const nftFixture = (tokenIdType: INft['tokenIdType']): INft => ({
  id: 'nft-1',
  tokenId: '7',
  tokenIdType,
  trackingId: 'track-1',
  standard: 'CEP78',
  contractPackageHash: CONTRACT_PACKAGE_HASH,
  contractPackageIcon: null,
  contactName: 'Test NFT Contract',
  ownerReverseLookupMode: false,
  metadata: {},
  previewUrl: null,
  proxyPreviewUrl: null,
  timestamp: '2026-01-01T00:00:00.000Z',
});

const RESOLVED_PACKAGE = {
  entryPointType: EntryPointType.Called,
  contractVersion: 4,
  protocolVersionMajor: 2,
  versionOnlyPinIsBound: true,
};

beforeEach(() => {
  jest.spyOn(entryPointTypeModule, 'resolvePackageEntryPoint').mockResolvedValue(RESOLVED_PACKAGE);
  jest.spyOn(entryPointTypeModule, 'readCep18Decimals').mockResolvedValue(6);
});

describe('CasperTransactionsRepository rpc plumbing', () => {
  beforeEach(() => jest.clearAllMocks());

  it('uses node time when the node is ahead of local-2s', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:10.000Z'));
    mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:09.000Z'));
    const repo = new CasperTransactionsRepository(GrpcUrl);
    await expect(repo.getDateForTransaction('mainnet')).resolves.toBe('2026-01-01T00:00:09.000Z');
    jest.useRealTimers();
  });

  it('falls back to local-2s when the node lags or errors', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:10.000Z'));
    mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:01.000Z'));
    const repo = new CasperTransactionsRepository(GrpcUrl);
    await expect(repo.getDateForTransaction('mainnet')).resolves.toBe('2026-01-01T00:00:08.000Z');
    mockGetStatus.mockRejectedValue(new Error('down'));
    await expect(repo.getDateForTransaction('mainnet')).resolves.toBe('2026-01-01T00:00:08.000Z');
    jest.useRealTimers();
  });

  it('logs the node-time read that sent it back to the device clock', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:10.000Z'));
    const log = {
      log: jest.fn(),
      logGroup: jest.fn(),
      logGroupEnd: jest.fn(),
      reportError: jest.fn(),
    };
    mockGetStatus.mockRejectedValue(new Error('down'));
    const repo = new CasperTransactionsRepository(GrpcUrl, {}, log);

    await expect(repo.getDateForTransaction('mainnet')).resolves.toBe('2026-01-01T00:00:08.000Z');

    expect(log.reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.stringContaining('getDateForTransaction'),
    );
    jest.useRealTimers();
  });

  it('getNetworkApiVersion returns apiVersion and wraps RPC failures', async () => {
    mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z', '1.5.8'));
    const repo = new CasperTransactionsRepository(GrpcUrl);
    await expect(repo.getNetworkApiVersion('testnet')).resolves.toBe('1.5.8');

    mockGetStatus.mockRejectedValue(new Error('down'));
    await expect(repo.getNetworkApiVersion('testnet')).rejects.toMatchObject({
      name: 'CasperTransactionsError',
      type: 'getNetworkApiVersion',
    });
  });

  it("default rpc options: 'fetch' handler + setReferrer, no Referer header", async () => {
    mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
    await new CasperTransactionsRepository(GrpcUrl).getNetworkApiVersion('mainnet');
    expect(mockHttpHandlerCtor).toHaveBeenCalledWith(GrpcUrl.mainnet, 'fetch');
    expect(mockSetReferrer).toHaveBeenCalledWith('https://casperwallet.io');
    expect(mockSetCustomHeaders).not.toHaveBeenCalled();
  });

  it("mobile rpc options: 'axios' handler + literal Referer header (+auth)", async () => {
    mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
    const repo = new CasperTransactionsRepository(GrpcUrl, {
      handlerType: 'axios',
      referrerMode: 'referer-header',
      authorizationHeader: 'token',
    });
    await repo.getNetworkApiVersion('mainnet');
    expect(mockHttpHandlerCtor).toHaveBeenCalledWith(GrpcUrl.mainnet, 'axios');
    expect(mockSetCustomHeaders).toHaveBeenCalledWith({
      Referer: 'https://casperwallet.io',
      Authorization: 'token',
    });
    expect(mockSetReferrer).not.toHaveBeenCalled();
  });

  it('default referrer mode still merges an Authorization header, without a Referer one', async () => {
    mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
    const repo = new CasperTransactionsRepository(GrpcUrl, { authorizationHeader: 'token' });
    await repo.getNetworkApiVersion('mainnet');
    expect(mockHttpHandlerCtor).toHaveBeenCalledWith(GrpcUrl.mainnet, 'fetch');
    expect(mockSetReferrer).toHaveBeenCalledWith('https://casperwallet.io');
    expect(mockSetCustomHeaders).toHaveBeenCalledWith({ Authorization: 'token' });
  });
});

describe('sendSignedTransaction', () => {
  beforeEach(() => jest.clearAllMocks());

  it('2.x uses putTransaction and returns the tx hash', async () => {
    mockPutTransaction.mockResolvedValue({ transactionHash: { toHex: () => 'aabb' } });
    const repo = new CasperTransactionsRepository(GrpcUrl);
    const tx = txFixture();
    await expect(
      repo.sendSignedTransaction({
        transaction: tx,
        network: 'mainnet',
        casperNetworkApiVersion: '2.0.0',
      }),
    ).resolves.toBe('aabb');
    expect(mockPutDeploy).not.toHaveBeenCalled();
  });

  it('2.x: InvalidDeployError when putTransaction returns falsy', async () => {
    mockPutTransaction.mockResolvedValue(null);
    const repo = new CasperTransactionsRepository(GrpcUrl);
    await expect(
      repo.sendSignedTransaction({
        transaction: txFixture(),
        network: 'mainnet',
        casperNetworkApiVersion: '2.0.0',
      }),
    ).rejects.toThrow('errors:deploy-rpc-error');
  });

  it('1.x uses putDeploy; InvalidDeployError when RPC returns falsy or tx has no deploy', async () => {
    mockPutDeploy.mockResolvedValue({ deployHash: { toHex: () => 'ccdd' } });
    const repo = new CasperTransactionsRepository(GrpcUrl);
    await expect(
      repo.sendSignedTransaction({
        transaction: txFixture(),
        network: 'mainnet',
        casperNetworkApiVersion: '1.5.8',
      }),
    ).resolves.toBe('ccdd');

    mockPutDeploy.mockResolvedValue(null);
    await expect(
      repo.sendSignedTransaction({
        transaction: txFixture(),
        network: 'mainnet',
        casperNetworkApiVersion: '1.5.8',
      }),
    ).rejects.toThrow('errors:deploy-rpc-error');
  });

  it('1.x: InvalidDeployError when the transaction has no deploy to submit', async () => {
    const { transaction: v1Tx } = txBuildersModule.buildCsprTransferTransactions(
      {
        network: 'mainnet',
        senderPublicKeyHex: sender,
        recipientPublicKeyHex: recipient,
        transferAmountMotes: '2500000000',
        timestamp: '2026-01-01T00:00:00.000Z',
      },
      '2.0.0',
    );
    expect(v1Tx.getDeploy()).toBeFalsy();

    const repo = new CasperTransactionsRepository(GrpcUrl);
    await expect(
      repo.sendSignedTransaction({
        transaction: v1Tx,
        network: 'mainnet',
        casperNetworkApiVersion: '1.5.8',
      }),
    ).rejects.toThrow('errors:deploy-rpc-error');
    expect(mockPutDeploy).not.toHaveBeenCalled();
  });

  it('carries the node error through sendSignedTransaction', async () => {
    const nodeError = Object.assign(new Error('Code: 500, err: deploy error'), {
      statusCode: 500,
      sourceErr: Object.assign(new Error('invalid deploy'), { code: -32008, data: 'bad hash' }),
    });
    mockPutTransaction.mockRejectedValue(nodeError);
    const repo = new CasperTransactionsRepository(GrpcUrl);

    await expect(
      repo.sendSignedTransaction({
        transaction: txFixture(),
        network: 'mainnet',
        casperNetworkApiVersion: '2.0.0',
      }),
    ).rejects.toMatchObject({
      name: 'CasperTransactionsError',
      sourceError: nodeError,
    });
  });
});

describe('signTransaction / signMessage', () => {
  beforeEach(() => jest.clearAllMocks());

  it('rejects with AlreadySignedError before invoking the signer when the key already approved', async () => {
    const keys = generateKeysFixture();
    const signed = await createPrivateKeySigner(keys).getSignedTransaction(txFixture());
    const { signer } = makeFakeSigner(keys.publicKeyHex.toUpperCase());
    const repo = new CasperTransactionsRepository(GrpcUrl);
    await expect(repo.signTransaction({ transaction: signed, signer })).rejects.toThrow(
      'errors:already-signed',
    );
    expect(signer.signTransaction).not.toHaveBeenCalled();
  });

  it('returns the signer pair for a fresh transaction; signMessage delegates raw bytes', async () => {
    const { signer } = makeFakeSigner(sender);
    const repo = new CasperTransactionsRepository(GrpcUrl);
    await expect(repo.signTransaction({ transaction: txFixture(), signer })).resolves.toEqual({
      signature: new Uint8Array([1]),
      signatureWithPrefix: new Uint8Array([2, 1]),
    });
    await expect(repo.signMessage({ message: 'm', signer })).resolves.toEqual(new Uint8Array([7]));
  });
});

describe('composed sends', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sendTokenTransfer (native) converts decimals, passes fallback deploy to the signer', async () => {
    mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
    mockPutTransaction.mockResolvedValue({ transactionHash: { toHex: () => 'ee' } });
    // The SDK CLValue-encodes the transfer amount as bytes, so the motes value is asserted
    // through the builder spy rather than the serialized transaction.
    const buildSpy = jest.spyOn(txBuildersModule, 'buildCsprTransferTransactions');
    const { signer, calls } = makeFakeSigner(sender);
    const repo = new CasperTransactionsRepository(GrpcUrl);
    await expect(
      repo.sendTokenTransfer({
        token: { ...CSPR_COIN },
        network: 'testnet',
        casperNetworkApiVersion: '2.0.0',
        toPublicKeyHex: recipient,
        amount: '2.5',
        paymentAmount: '0.1',
        memo: '42',
        signer,
      }),
    ).resolves.toBe('ee');
    expect(calls[0].fallbackDeploy).toBeTruthy(); // fallback always provided
    expect(buildSpy).toHaveBeenCalledWith(
      expect.objectContaining({ transferAmountMotes: '2500000000', memo: '42' }),
      '2.0.0',
    );
  });

  it('sendTokenTransfer (CEP-18) converts amount with token.decimals and payment with CSPR decimals', async () => {
    mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
    mockPutTransaction.mockResolvedValue({ transactionHash: { toHex: () => 'cep18' } });
    const buildSpy = jest.spyOn(txBuildersModule, 'buildCep18TransferTransactions');
    const { signer } = makeFakeSigner(sender);
    const repo = new CasperTransactionsRepository(GrpcUrl);
    await expect(
      repo.sendTokenTransfer({
        token: cep18Token,
        network: 'testnet',
        casperNetworkApiVersion: '2.0.0',
        toPublicKeyHex: recipient,
        amount: '1.5',
        paymentAmount: '2.5',
        signer,
      }),
    ).resolves.toBe('cep18');
    expect(buildSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        contractPackageHash: cep18Token.contractPackageHash,
        transferAmountMotes: '1500000',
        paymentAmountMotes: '2500000000',
      }),
      '2.0.0',
    );
  });

  it('sendTokenTransfer builds a CEP-18 transfer for a token whose symbol is CSPR', async () => {
    mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
    mockPutTransaction.mockResolvedValue({ transactionHash: { toHex: () => 'cep18' } });
    const cep18Spy = jest.spyOn(txBuildersModule, 'buildCep18TransferTransactions');
    const nativeSpy = jest.spyOn(txBuildersModule, 'buildCsprTransferTransactions');
    const token = new TokenDto('testnet', {
      contract_package_hash: cep18Token.contractPackageHash,
      metadata: {
        decimals: 6,
        symbol: 'CSPR',
        name: 'CSPR',
        balances_uref: '',
        total_supply_uref: '',
      },
    });
    const { signer } = makeFakeSigner(sender);
    const repo = new CasperTransactionsRepository(GrpcUrl);
    await repo.sendTokenTransfer({
      token,
      network: 'testnet',
      casperNetworkApiVersion: '2.0.0',
      toPublicKeyHex: recipient,
      amount: '1.5',
      paymentAmount: '2.5',
      signer,
    });
    expect(nativeSpy).not.toHaveBeenCalled();
    expect(cep18Spy).toHaveBeenCalledWith(
      expect.objectContaining({
        contractPackageHash: cep18Token.contractPackageHash,
        transferAmountMotes: '1500000',
      }),
      '2.0.0',
    );
  });

  describe('sendNftTransfer', () => {
    it('uint tokenIdType sets tokenId, leaves tokenHash unset', async () => {
      mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
      mockPutTransaction.mockResolvedValue({ transactionHash: { toHex: () => 'nft-uint' } });
      const buildSpy = jest.spyOn(txBuildersModule, 'buildNftTransferTransactions');
      const { signer } = makeFakeSigner(sender);
      const repo = new CasperTransactionsRepository(GrpcUrl);
      await expect(
        repo.sendNftTransfer({
          nft: nftFixture('uint'),
          network: 'testnet',
          casperNetworkApiVersion: '2.0.0',
          toPublicKeyHex: recipient,
          paymentAmount: '0.1',
          signer,
        }),
      ).resolves.toBe('nft-uint');
      expect(buildSpy).toHaveBeenCalledWith(
        expect.objectContaining({ tokenId: '7', tokenHash: undefined }),
        '2.0.0',
      );
    });

    it('hash tokenIdType sets tokenHash, leaves tokenId unset', async () => {
      mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
      mockPutTransaction.mockResolvedValue({ transactionHash: { toHex: () => 'nft-hash' } });
      const buildSpy = jest.spyOn(txBuildersModule, 'buildNftTransferTransactions');
      const { signer } = makeFakeSigner(sender);
      const repo = new CasperTransactionsRepository(GrpcUrl);
      await expect(
        repo.sendNftTransfer({
          nft: nftFixture('hash'),
          network: 'testnet',
          casperNetworkApiVersion: '2.0.0',
          toPublicKeyHex: recipient,
          paymentAmount: '0.1',
          signer,
        }),
      ).resolves.toBe('nft-hash');
      expect(buildSpy).toHaveBeenCalledWith(
        expect.objectContaining({ tokenId: undefined, tokenHash: '7' }),
        '2.0.0',
      );
    });
  });

  describe('sendDelegation', () => {
    it.each<AuctionManagerEntryPointType>(['DELEGATE', 'UNDELEGATE', 'REDELEGATE'])(
      'builds via the auction manager builder and converts stake/payment with CSPR decimals — %s',
      async entryPoint => {
        mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
        mockPutTransaction.mockResolvedValue({
          transactionHash: { toHex: () => `hash-${entryPoint}` },
        });
        const buildSpy = jest.spyOn(txBuildersModule, 'buildAuctionManagerTransactions');
        const { signer } = makeFakeSigner(sender);
        const repo = new CasperTransactionsRepository(GrpcUrl);
        await expect(
          repo.sendDelegation({
            network: 'testnet',
            casperNetworkApiVersion: '2.0.0',
            entryPoint,
            stake: '10',
            paymentAmount: '2.5',
            validatorPublicKeyHex: recipient,
            newValidatorPublicKeyHex: entryPoint === 'REDELEGATE' ? newValidator : undefined,
            signer,
          }),
        ).resolves.toBe(`hash-${entryPoint}`);
        expect(buildSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            entryPoint,
            delegatorPublicKeyHex: sender,
            amountMotes: '10000000000',
            paymentAmountMotes: '2500000000',
          }),
          '2.0.0',
        );
      },
    );
  });

  it('feeds getDateForTransaction result into the builder', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:10.000Z'));
    mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:09.000Z'));
    mockPutTransaction.mockResolvedValue({ transactionHash: { toHex: () => 'ts' } });
    const buildSpy = jest.spyOn(txBuildersModule, 'buildCsprTransferTransactions');
    const { signer } = makeFakeSigner(sender);
    const repo = new CasperTransactionsRepository(GrpcUrl);
    await repo.sendTokenTransfer({
      token: { ...CSPR_COIN },
      network: 'testnet',
      casperNetworkApiVersion: '2.0.0',
      toPublicKeyHex: recipient,
      amount: '1',
      paymentAmount: '0.1',
      signer,
    });
    expect(buildSpy).toHaveBeenCalledWith(
      expect.objectContaining({ timestamp: '2026-01-01T00:00:09.000Z' }),
      '2.0.0',
    );
    jest.useRealTimers();
  });

  it.each([
    [
      'a native token transfer',
      (repo: CasperTransactionsRepository, signer: ICasperSigner, network: CasperNetwork) =>
        repo.sendTokenTransfer({
          token: { ...CSPR_COIN },
          network,
          casperNetworkApiVersion: '2.0.0',
          toPublicKeyHex: recipient,
          amount: '2.5',
          paymentAmount: '0.1',
          signer,
        }),
    ],
    [
      'a CEP-18 token transfer',
      (repo: CasperTransactionsRepository, signer: ICasperSigner, network: CasperNetwork) =>
        repo.sendTokenTransfer({
          token: cep18Token,
          network,
          casperNetworkApiVersion: '2.0.0',
          toPublicKeyHex: recipient,
          amount: '2.5',
          paymentAmount: '3',
          signer,
        }),
    ],
    [
      'an NFT transfer',
      (repo: CasperTransactionsRepository, signer: ICasperSigner, network: CasperNetwork) =>
        repo.sendNftTransfer({
          nft: nftFixture('uint'),
          network,
          casperNetworkApiVersion: '2.0.0',
          toPublicKeyHex: recipient,
          paymentAmount: '15',
          signer,
        }),
    ],
    [
      'a delegation',
      (repo: CasperTransactionsRepository, signer: ICasperSigner, network: CasperNetwork) =>
        repo.sendDelegation({
          network,
          casperNetworkApiVersion: '2.0.0',
          entryPoint: 'DELEGATE' as AuctionManagerEntryPointType,
          stake: '500',
          paymentAmount: '2.5',
          validatorPublicKeyHex: recipient,
          signer,
        }),
    ],
  ])('refuses %s on an unknown network before reading the node', async (_, send) => {
    const { signer } = makeFakeSigner(sender);

    await expect(
      send(new CasperTransactionsRepository(GrpcUrl), signer, 'foo' as CasperNetwork),
    ).rejects.toMatchObject({
      name: 'CasperTransactionsError',
      message: expect.stringContaining('Unknown Casper network "foo"'),
    });
    expect(mockGetStatus).not.toHaveBeenCalled();
    expect(entryPointTypeModule.resolvePackageEntryPoint).not.toHaveBeenCalled();
    expect(entryPointTypeModule.readCep18Decimals).not.toHaveBeenCalled();
    expect(signer.getSignedTransaction).not.toHaveBeenCalled();
    expect(mockPutTransaction).not.toHaveBeenCalled();
  });

  describe('error wrapping', () => {
    it('wraps a plain error thrown inside sendTokenTransfer as CasperTransactionsError', async () => {
      mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
      const { signer } = makeFakeSigner(sender);
      (signer.getSignedTransaction as jest.Mock).mockRejectedValueOnce(new Error('signer offline'));
      const repo = new CasperTransactionsRepository(GrpcUrl);
      await expect(
        repo.sendTokenTransfer({
          token: { ...CSPR_COIN },
          network: 'testnet',
          casperNetworkApiVersion: '2.0.0',
          toPublicKeyHex: recipient,
          amount: '1',
          paymentAmount: '0.1',
          signer,
        }),
      ).rejects.toMatchObject({
        name: 'CasperTransactionsError',
        type: 'sendTokenTransfer',
        message: 'signer offline',
      });
    });

    it('rethrows a nested CasperTransactionsError untouched (not relabeled)', async () => {
      mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
      const { signer } = makeFakeSigner(sender);
      (signer.getSignedTransaction as jest.Mock).mockRejectedValueOnce(
        new CasperTransactionsError(new Error('unrelated failure'), 'signMessage'),
      );
      const repo = new CasperTransactionsRepository(GrpcUrl);
      await expect(
        repo.sendTokenTransfer({
          token: { ...CSPR_COIN },
          network: 'testnet',
          casperNetworkApiVersion: '2.0.0',
          toPublicKeyHex: recipient,
          amount: '1',
          paymentAmount: '0.1',
          signer,
        }),
      ).rejects.toMatchObject({ name: 'CasperTransactionsError', type: 'signMessage' });
    });

    it('rethrows InvalidDeployError from a nested submit untouched (not relabeled)', async () => {
      mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
      mockPutTransaction.mockResolvedValue(null);
      const { signer } = makeFakeSigner(sender);
      const repo = new CasperTransactionsRepository(GrpcUrl);
      await expect(
        repo.sendTokenTransfer({
          token: { ...CSPR_COIN },
          network: 'testnet',
          casperNetworkApiVersion: '2.0.0',
          toPublicKeyHex: recipient,
          amount: '1',
          paymentAmount: '0.1',
          signer,
        }),
      ).rejects.toMatchObject({ name: 'DeploysRepositoryError', type: 'invalidDeploy' });
    });

    it('rethrows a LedgerError from a nested signer untouched (not wrapped)', async () => {
      mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
      const { signer } = makeFakeSigner(sender);
      const ledgerError = new LedgerError({ status: LedgerEventStatus.SignatureCanceled });
      (signer.getSignedTransaction as jest.Mock).mockRejectedValueOnce(ledgerError);
      const repo = new CasperTransactionsRepository(GrpcUrl);
      await expect(
        repo.sendTokenTransfer({
          token: { ...CSPR_COIN },
          network: 'testnet',
          casperNetworkApiVersion: '2.0.0',
          toPublicKeyHex: recipient,
          amount: '1',
          paymentAmount: '0.1',
          signer,
        }),
      ).rejects.toBe(ledgerError);
    });

    it('passes a FallbackDeployMismatchError from the signer through unchanged', async () => {
      mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
      const { signer } = makeFakeSigner(sender);
      const mismatch = new FallbackDeployMismatchError('args');
      (signer.getSignedTransaction as jest.Mock).mockRejectedValueOnce(mismatch);
      const repo = new CasperTransactionsRepository(GrpcUrl);
      await expect(
        repo.sendTokenTransfer({
          token: { ...CSPR_COIN },
          network: 'testnet',
          casperNetworkApiVersion: '2.0.0',
          toPublicKeyHex: recipient,
          amount: '1',
          paymentAmount: '0.1',
          signer,
        }),
      ).rejects.toBe(mismatch);
    });

    it.each([
      [
        'sendNftTransfer',
        (repo: CasperTransactionsRepository, signer: ICasperSigner) =>
          repo.sendNftTransfer({
            nft: nftFixture('uint'),
            network: 'testnet',
            casperNetworkApiVersion: '2.0.0',
            toPublicKeyHex: recipient,
            paymentAmount: '15',
            signer,
          }),
      ],
      [
        'sendDelegation',
        (repo: CasperTransactionsRepository, signer: ICasperSigner) =>
          repo.sendDelegation({
            network: 'testnet',
            casperNetworkApiVersion: '2.0.0',
            entryPoint: 'DELEGATE' as AuctionManagerEntryPointType,
            stake: '500',
            paymentAmount: '2.5',
            validatorPublicKeyHex: recipient,
            newValidatorPublicKeyHex: newValidator,
            signer,
          }),
      ],
      [
        'signTransaction',
        (repo: CasperTransactionsRepository, signer: ICasperSigner) =>
          repo.signTransaction({ transaction: txFixture(), signer }),
      ],
      [
        'signMessage',
        (repo: CasperTransactionsRepository, signer: ICasperSigner) =>
          repo.signMessage({ message: 'hello', signer }),
      ],
    ])('tags a plain error thrown inside %s with that method name', async (type, invoke) => {
      mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
      const { signer } = makeFakeSigner(sender);
      const boom = new Error('signer offline');
      (signer.getSignedTransaction as jest.Mock).mockRejectedValue(boom);
      (signer.signTransaction as jest.Mock).mockRejectedValue(boom);
      (signer.signMessage as jest.Mock).mockRejectedValue(boom);

      await expect(invoke(new CasperTransactionsRepository(GrpcUrl), signer)).rejects.toMatchObject(
        {
          name: 'CasperTransactionsError',
          type,
          message: 'signer offline',
        },
      );
    });
  });
});

const makeOldAppLedgerService = () => ({
  getSignedTransaction: jest.fn(
    async (
      tx: Transaction,
      _account: unknown,
      fallbackTxFromDeploy?: Transaction,
    ): Promise<Transaction> => {
      if (!fallbackTxFromDeploy) {
        throw new LedgerError({ status: LedgerEventStatus.TransactionForOldAppVersion });
      }

      return fallbackTxFromDeploy;
    },
  ),
});

describe('sendDexTransaction', () => {
  beforeEach(() => jest.clearAllMocks());

  const dexBuilt = (over: Partial<IBuiltDexTransaction>): IBuiltDexTransaction =>
    ({
      kind: 'swap',
      entryPoint: 'swap_exact_cspr_for_tokens',
      paymentMotes: '15000000000',
      ...over,
    }) as IBuiltDexTransaction;

  it('signs and submits a V1 artifact via putTransaction, no fallback option', async () => {
    mockPutTransaction.mockResolvedValue({ transactionHash: { toHex: () => 'a1' } });
    const { signer } = makeFakeSigner(sender);
    const repo = new CasperTransactionsRepository(GrpcUrl);
    await expect(
      repo.sendDexTransaction({
        built: dexBuilt({ transaction: txFixture() }),
        network: 'mainnet',
        signer,
      }),
    ).resolves.toBe('a1');
    expect(mockPutDeploy).not.toHaveBeenCalled();
    expect((signer.getSignedTransaction as jest.Mock).mock.calls[0][1]).toBeUndefined();
  });

  it('wraps, signs and submits a deploy artifact via putDeploy', async () => {
    mockPutDeploy.mockResolvedValue({ deployHash: { toHex: () => 'b2' } });
    const { signer } = makeFakeSigner(sender);
    const repo = new CasperTransactionsRepository(GrpcUrl);
    const deploy = deployFixture();
    await expect(
      repo.sendDexTransaction({ built: dexBuilt({ deploy }), network: 'mainnet', signer }),
    ).resolves.toBe('b2');
    expect(mockPutTransaction).not.toHaveBeenCalled();
    expect((signer.getSignedTransaction as jest.Mock).mock.calls[0][1]).toEqual({
      fallbackDeploy: deploy,
    });
  });

  it('a Ledger on a pre-v3 app signs the deploy artifact instead of being told to update', async () => {
    mockPutDeploy.mockResolvedValue({ deployHash: { toHex: () => 'c3' } });
    const deploy = deployFixture();
    const ledgerService = makeOldAppLedgerService();
    const signer = createLedgerSigner({
      service: ledgerService as unknown as ICasperLedgerService,
      publicKeyHex: sender,
    });
    const repo = new CasperTransactionsRepository(GrpcUrl);

    await expect(
      repo.sendDexTransaction({ built: dexBuilt({ deploy }), network: 'mainnet', signer }),
    ).resolves.toBe('c3');
  });

  it('V1 artifact: InvalidDeployError (not wrapped) when putTransaction resolves falsy', async () => {
    mockPutTransaction.mockResolvedValue(null);
    const { signer } = makeFakeSigner(sender);
    const repo = new CasperTransactionsRepository(GrpcUrl);
    await expect(
      repo.sendDexTransaction({
        built: dexBuilt({ transaction: txFixture() }),
        network: 'mainnet',
        signer,
      }),
    ).rejects.toMatchObject({ name: 'DeploysRepositoryError', message: 'errors:deploy-rpc-error' });
  });

  it('deploy artifact: InvalidDeployError (not wrapped) when putDeploy resolves falsy', async () => {
    mockPutDeploy.mockResolvedValue(null);
    const { signer } = makeFakeSigner(sender);
    const repo = new CasperTransactionsRepository(GrpcUrl);
    const deploy = deployFixture();
    await expect(
      repo.sendDexTransaction({ built: dexBuilt({ deploy }), network: 'mainnet', signer }),
    ).rejects.toMatchObject({ name: 'DeploysRepositoryError', message: 'errors:deploy-rpc-error' });
  });

  it('rejects a malformed artifact and wraps plain errors with its own type', async () => {
    const { signer } = makeFakeSigner(sender);
    const repo = new CasperTransactionsRepository(GrpcUrl);
    await expect(
      repo.sendDexTransaction({ built: dexBuilt({}), network: 'mainnet', signer }),
    ).rejects.toThrow('errors:deploy-rpc-error');

    (signer.getSignedTransaction as jest.Mock).mockRejectedValueOnce(new Error('nope'));
    await expect(
      repo.sendDexTransaction({
        built: dexBuilt({ transaction: txFixture() }),
        network: 'mainnet',
        signer,
      }),
    ).rejects.toMatchObject({ name: 'CasperTransactionsError', type: 'sendDexTransaction' });
  });
});

describe('transfer entry point guard', () => {
  const sendCep18 = (signer: ICasperSigner) =>
    new CasperTransactionsRepository(GrpcUrl).sendTokenTransfer({
      token: cep18Token,
      network: 'testnet',
      casperNetworkApiVersion: '2.0.0',
      toPublicKeyHex: recipient,
      amount: '1.5',
      paymentAmount: '2.5',
      signer,
    });

  const sendNft = (signer: ICasperSigner) =>
    new CasperTransactionsRepository(GrpcUrl).sendNftTransfer({
      nft: nftFixture('uint'),
      network: 'testnet',
      casperNetworkApiVersion: '2.0.0',
      toPublicKeyHex: recipient,
      paymentAmount: '2.5',
      signer,
    });

  beforeEach(() => {
    mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
    mockPutTransaction.mockResolvedValue({ transactionHash: { toHex: () => 'submitted' } });
  });

  it('resolves the CEP-18 package once and pins both signed forms to its version', async () => {
    const resolver = jest.spyOn(entryPointTypeModule, 'resolvePackageEntryPoint');
    const { signer } = makeFakeSigner(sender);

    await expect(sendCep18(signer)).resolves.toBe('submitted');

    expect(resolver).toHaveBeenCalledTimes(1);
    expect(resolver).toHaveBeenCalledWith(
      CONTRACT_PACKAGE_HASH,
      'transfer',
      expect.anything(),
      expect.anything(),
      undefined,
    );
    const [tx, options] = (signer.getSignedTransaction as jest.Mock).mock.calls[0];
    const target = tx.target.stored?.id.byPackageHash;
    expect(target.addr.toHex()).toBe(CONTRACT_PACKAGE_HASH);
    expect(target.version).toBe(4);
    expect(target.protocolVersionMajor).toBe(2);
    expect(options.fallbackDeploy.session.storedVersionedContractByHash.entryPoint).toBe(
      'transfer',
    );
    expect(options.fallbackDeploy.session.storedVersionedContractByHash.version).toBe(4);
  });

  it.each([
    [EntryPointType.Caller, 'callerEntryPoint', 'errors:caller-entry-point'],
    [EntryPointType.Session, 'callerEntryPoint', 'errors:caller-entry-point'],
    [null, 'unverifiedEntryPoint', 'errors:unverified-entry-point'],
  ])(
    'refuses a CEP-18 transfer to a %s entry point before signing',
    async (resolved, reason, message) => {
      jest
        .spyOn(entryPointTypeModule, 'resolvePackageEntryPoint')
        .mockResolvedValue(
          resolved === null ? null : { ...RESOLVED_PACKAGE, entryPointType: resolved },
        );
      const { signer } = makeFakeSigner(sender);

      const rejection = sendCep18(signer);

      await expect(rejection).rejects.toBeInstanceOf(TransferEntryPointError);
      await expect(rejection).rejects.toMatchObject({ reason, message, type: 'sendTokenTransfer' });
      expect(signer.getSignedTransaction).not.toHaveBeenCalled();
      expect(mockPutTransaction).not.toHaveBeenCalled();
      expect(mockPutDeploy).not.toHaveBeenCalled();
    },
  );

  it('fails a CEP-18 transfer with a plain CasperTransactionsError when the node is unreachable', async () => {
    const unreachable = new Error('failed to send http request, details: fetch failed');
    jest.spyOn(entryPointTypeModule, 'resolvePackageEntryPoint').mockRejectedValue(unreachable);
    const { signer } = makeFakeSigner(sender);

    const rejection = sendCep18(signer);

    await expect(rejection).rejects.not.toBeInstanceOf(TransferEntryPointError);
    await expect(rejection).rejects.toMatchObject({
      name: 'CasperTransactionsError',
      type: 'sendTokenTransfer',
      message: unreachable.message,
    });
    expect(signer.getSignedTransaction).not.toHaveBeenCalled();
    expect(mockPutTransaction).not.toHaveBeenCalled();
    expect(mockPutDeploy).not.toHaveBeenCalled();
  });

  it('reuses one entry point cache per network across token and NFT sends', async () => {
    const resolver = jest.spyOn(entryPointTypeModule, 'resolvePackageEntryPoint');
    const { signer } = makeFakeSigner(sender);
    const repo = new CasperTransactionsRepository(GrpcUrl);
    const send = (network: 'testnet' | 'mainnet') =>
      repo.sendTokenTransfer({
        token: cep18Token,
        network,
        casperNetworkApiVersion: '2.0.0',
        toPublicKeyHex: recipient,
        amount: '1.5',
        paymentAmount: '2.5',
        signer,
      });

    await send('testnet');
    await repo.sendNftTransfer({
      nft: nftFixture('uint'),
      network: 'testnet',
      casperNetworkApiVersion: '2.0.0',
      toPublicKeyHex: recipient,
      paymentAmount: '2.5',
      signer,
    });
    await send('mainnet');

    const [token, nft, mainnet] = resolver.mock.calls.map(call => call[3]);
    expect(token).toBeDefined();
    expect(nft).toBe(token);
    expect(mainnet).not.toBe(token);
  });

  it('does not look up a native CSPR transfer', async () => {
    const resolver = jest.spyOn(entryPointTypeModule, 'resolvePackageEntryPoint');
    const { signer } = makeFakeSigner(sender);

    await expect(
      new CasperTransactionsRepository(GrpcUrl).sendTokenTransfer({
        token: { ...CSPR_COIN },
        network: 'testnet',
        casperNetworkApiVersion: '2.0.0',
        toPublicKeyHex: recipient,
        amount: '2.5',
        paymentAmount: '0.1',
        signer,
      }),
    ).resolves.toBe('submitted');
    expect(resolver).not.toHaveBeenCalled();
  });

  it('resolves the NFT package once and pins both signed forms to its version', async () => {
    const resolver = jest.spyOn(entryPointTypeModule, 'resolvePackageEntryPoint');
    const { signer } = makeFakeSigner(sender);

    await expect(sendNft(signer)).resolves.toBe('submitted');

    expect(resolver).toHaveBeenCalledTimes(1);
    expect(resolver).toHaveBeenCalledWith(
      CONTRACT_PACKAGE_HASH,
      'transfer',
      expect.anything(),
      expect.anything(),
      undefined,
    );
    const [tx, options] = (signer.getSignedTransaction as jest.Mock).mock.calls[0];
    const target = tx.target.stored?.id.byPackageHash;
    expect(target.addr.toHex()).toBe(CONTRACT_PACKAGE_HASH);
    expect(target.version).toBe(4);
    expect(target.protocolVersionMajor).toBe(2);
    expect(options.fallbackDeploy.session.storedVersionedContractByHash.entryPoint).toBe(
      'transfer',
    );
    expect(options.fallbackDeploy.session.storedVersionedContractByHash.version).toBe(4);
  });

  it('resolves transfer_from for a CEP-95 NFT and pins both forms', async () => {
    const resolver = jest.spyOn(entryPointTypeModule, 'resolvePackageEntryPoint');
    const { signer } = makeFakeSigner(sender);

    await expect(
      new CasperTransactionsRepository(GrpcUrl).sendNftTransfer({
        nft: { ...nftFixture('uint'), standard: 'CEP95' },
        network: 'testnet',
        casperNetworkApiVersion: '2.0.0',
        toPublicKeyHex: recipient,
        paymentAmount: '2.5',
        signer,
      }),
    ).resolves.toBe('submitted');

    expect(resolver).toHaveBeenCalledWith(
      CONTRACT_PACKAGE_HASH,
      'transfer_from',
      expect.anything(),
      expect.anything(),
      undefined,
    );
    const [tx, options] = (signer.getSignedTransaction as jest.Mock).mock.calls[0];
    expect(tx.target.stored?.id.byPackageHash.version).toBe(4);
    expect(options.fallbackDeploy.session.storedVersionedContractByHash.version).toBe(4);
  });

  it('pins the Deploy-derived transaction on a 1.x API', async () => {
    mockPutDeploy.mockResolvedValue({ deployHash: { toHex: () => 'submitted' } });
    const { signer } = makeFakeSigner(sender);

    await expect(
      new CasperTransactionsRepository(GrpcUrl).sendNftTransfer({
        nft: nftFixture('uint'),
        network: 'testnet',
        casperNetworkApiVersion: '1.5.8',
        toPublicKeyHex: recipient,
        paymentAmount: '2.5',
        signer,
      }),
    ).resolves.toBe('submitted');

    const [tx] = (signer.getSignedTransaction as jest.Mock).mock.calls[0];
    expect(tx.getDeploy().session.storedVersionedContractByHash.version).toBe(4);
  });

  it('fails an NFT transfer with a plain CasperTransactionsError when the node is unreachable', async () => {
    const unreachable = new Error('failed to send http request, details: fetch failed');
    jest.spyOn(entryPointTypeModule, 'resolvePackageEntryPoint').mockRejectedValue(unreachable);
    const { signer } = makeFakeSigner(sender);

    const rejection = sendNft(signer);

    await expect(rejection).rejects.not.toBeInstanceOf(TransferEntryPointError);
    await expect(rejection).rejects.toMatchObject({
      name: 'CasperTransactionsError',
      type: 'sendNftTransfer',
      message: unreachable.message,
    });
    expect(signer.getSignedTransaction).not.toHaveBeenCalled();
    expect(mockPutTransaction).not.toHaveBeenCalled();
    expect(mockPutDeploy).not.toHaveBeenCalled();
  });

  it.each([
    [EntryPointType.Caller, 'callerEntryPoint', 'errors:caller-entry-point'],
    [EntryPointType.Session, 'callerEntryPoint', 'errors:caller-entry-point'],
    [null, 'unverifiedEntryPoint', 'errors:unverified-entry-point'],
  ])('refuses an NFT transfer when the resolver gives %s', async (resolved, reason, message) => {
    jest
      .spyOn(entryPointTypeModule, 'resolvePackageEntryPoint')
      .mockResolvedValue(
        resolved === null ? null : { ...RESOLVED_PACKAGE, entryPointType: resolved },
      );
    const { signer } = makeFakeSigner(sender);

    const rejection = sendNft(signer);

    await expect(rejection).rejects.toBeInstanceOf(TransferEntryPointError);
    await expect(rejection).rejects.toMatchObject({ reason, message, type: 'sendNftTransfer' });
    expect(signer.getSignedTransaction).not.toHaveBeenCalled();
    expect(mockPutTransaction).not.toHaveBeenCalled();
    expect(mockPutDeploy).not.toHaveBeenCalled();
  });

  describe('unbound version-only pin', () => {
    const unbound = { ...RESOLVED_PACKAGE, versionOnlyPinIsBound: false };
    const sendCep18On = (signer: ICasperSigner, casperNetworkApiVersion: string) =>
      new CasperTransactionsRepository(GrpcUrl).sendTokenTransfer({
        token: cep18Token,
        network: 'testnet',
        casperNetworkApiVersion,
        toPublicKeyHex: recipient,
        amount: '1.5',
        paymentAmount: '2.5',
        signer,
      });

    it('passes the fallback Deploy to the signer on 2.x when the pin is bound', async () => {
      const { signer } = makeFakeSigner(sender);

      await sendCep18On(signer, '2.0.0');

      expect(
        (signer.getSignedTransaction as jest.Mock).mock.calls[0][1].fallbackDeploy,
      ).toBeTruthy();
    });

    it.each([
      ['CEP-18', (signer: ICasperSigner) => sendCep18On(signer, '2.0.0')],
      ['NFT', (signer: ICasperSigner) => sendNft(signer)],
    ])('signs a %s transfer on 2.x without a fallback Deploy', async (_name, send) => {
      jest.spyOn(entryPointTypeModule, 'resolvePackageEntryPoint').mockResolvedValue(unbound);
      const { signer } = makeFakeSigner(sender);

      await expect(send(signer)).resolves.toBe('submitted');

      const [tx, options] = (signer.getSignedTransaction as jest.Mock).mock.calls[0];
      expect(tx.target.stored?.id.byPackageHash.version).toBe(4);
      expect(options?.fallbackDeploy).toBeUndefined();
    });

    it.each([
      ['CEP-18', 'sendTokenTransfer', (signer: ICasperSigner) => sendCep18On(signer, '1.5.8')],
      [
        'NFT',
        'sendNftTransfer',
        (signer: ICasperSigner) =>
          new CasperTransactionsRepository(GrpcUrl).sendNftTransfer({
            nft: nftFixture('uint'),
            network: 'testnet',
            casperNetworkApiVersion: '1.5.8',
            toPublicKeyHex: recipient,
            paymentAmount: '2.5',
            signer,
          }),
      ],
    ])('refuses a %s transfer on 1.x before signing', async (_name, type, send) => {
      jest.spyOn(entryPointTypeModule, 'resolvePackageEntryPoint').mockResolvedValue(unbound);
      const { signer } = makeFakeSigner(sender);

      const rejection = send(signer);

      await expect(rejection).rejects.toBeInstanceOf(TransferEntryPointError);
      await expect(rejection).rejects.toMatchObject({ reason: 'unverifiedEntryPoint', type });
      expect(signer.getSignedTransaction).not.toHaveBeenCalled();
      expect(mockPutDeploy).not.toHaveBeenCalled();
    });

    it('refuses a transfer to an entry point type outside the allow-list', async () => {
      jest
        .spyOn(entryPointTypeModule, 'resolvePackageEntryPoint')
        .mockResolvedValue({ ...RESOLVED_PACKAGE, entryPointType: 'Foo' as EntryPointType });
      const { signer } = makeFakeSigner(sender);

      const rejection = sendCep18(signer);

      await expect(rejection).rejects.toBeInstanceOf(TransferEntryPointError);
      await expect(rejection).rejects.toMatchObject({ reason: 'unverifiedEntryPoint' });
      expect(signer.getSignedTransaction).not.toHaveBeenCalled();
    });
  });

  describe('with a logger', () => {
    const sendWithLog = (casperNetworkApiVersion = '2.0.0') => {
      const log = { reportError: jest.fn() } as unknown as ILogger;
      const send = new CasperTransactionsRepository(GrpcUrl, {}, log).sendTokenTransfer({
        token: cep18Token,
        network: 'testnet',
        casperNetworkApiVersion,
        toPublicKeyHex: recipient,
        amount: '1.5',
        paymentAmount: '2.5',
        signer: makeFakeSigner(sender).signer,
      });

      return { log, send };
    };

    it('passes its logger to the resolver', async () => {
      const resolver = jest.spyOn(entryPointTypeModule, 'resolvePackageEntryPoint');
      const { log, send } = sendWithLog();

      await send;

      expect(resolver.mock.calls[0][4]).toBe(log);
    });

    it.each([
      ['an unresolved entry point', null, '2.0.0', 'could not be resolved'],
      [
        'a Caller entry point',
        { ...RESOLVED_PACKAGE, entryPointType: EntryPointType.Caller },
        '2.0.0',
        'Caller',
      ],
      [
        'an unbound version-only pin on 1.x',
        { ...RESOLVED_PACKAGE, versionOnlyPinIsBound: false },
        '1.5.8',
        'not bound',
      ],
    ])('reports why it refuses %s', async (_, resolved, apiVersion, cause) => {
      jest.spyOn(entryPointTypeModule, 'resolvePackageEntryPoint').mockResolvedValue(resolved);
      const { log, send } = sendWithLog(apiVersion);

      await expect(send).rejects.toBeInstanceOf(TransferEntryPointError);
      expect(log.reportError).toHaveBeenCalledWith(
        expect.any(TransferEntryPointError),
        expect.stringContaining(cause),
      );
      expect(log.reportError).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining(CONTRACT_PACKAGE_HASH),
      );
    });
  });
});

describe('on-chain token decimals', () => {
  const send = (
    signer: ICasperSigner,
    token: IToken = cep18Token,
    log?: ILogger,
    network: 'testnet' | 'mainnet' = 'testnet',
  ) =>
    new CasperTransactionsRepository(GrpcUrl, {}, log).sendTokenTransfer({
      token,
      network,
      casperNetworkApiVersion: '2.0.0',
      toPublicKeyHex: recipient,
      amount: '1.5',
      paymentAmount: '2.5',
      signer,
    });

  beforeEach(() => {
    mockGetStatus.mockResolvedValue(nodeStatus('2026-01-01T00:00:00.000Z'));
    mockPutTransaction.mockResolvedValue({ transactionHash: { toHex: () => 'submitted' } });
  });

  it('scales with the on-chain value, reading the pinned version once', async () => {
    const reader = jest.spyOn(entryPointTypeModule, 'readCep18Decimals');
    const buildSpy = jest.spyOn(txBuildersModule, 'buildCep18TransferTransactions');
    const log = { reportError: jest.fn() } as unknown as ILogger;
    const { signer } = makeFakeSigner(sender);

    await expect(send(signer, cep18Token, log)).resolves.toBe('submitted');

    expect(reader).toHaveBeenCalledTimes(1);
    expect(reader).toHaveBeenCalledWith(
      CONTRACT_PACKAGE_HASH,
      { contractVersion: 4, protocolVersionMajor: 2 },
      expect.anything(),
      expect.anything(),
      log,
    );
    expect(buildSpy).toHaveBeenCalledWith(
      expect.objectContaining({ transferAmountMotes: '1500000' }),
      '2.0.0',
    );
  });

  it('refuses a mismatch with the API value, reports it and signs nothing', async () => {
    jest.spyOn(entryPointTypeModule, 'readCep18Decimals').mockResolvedValue(7);
    const buildSpy = jest.spyOn(txBuildersModule, 'buildCep18TransferTransactions');
    buildSpy.mockClear();
    const log = { reportError: jest.fn() } as unknown as ILogger;
    const { signer } = makeFakeSigner(sender);

    const rejection = send(signer, cep18Token, log);

    await expect(rejection).rejects.toBeInstanceOf(TransferDecimalsError);
    await expect(rejection).rejects.toMatchObject({
      reason: 'decimalsMismatch',
      apiDecimals: 6,
      onChainDecimals: 7,
      message: 'errors:token-decimals-mismatch',
      type: 'sendTokenTransfer',
    });
    expect(buildSpy).not.toHaveBeenCalled();
    expect(signer.getSignedTransaction).not.toHaveBeenCalled();
    expect(log.reportError).toHaveBeenCalledWith(
      expect.any(TransferDecimalsError),
      expect.stringMatching(new RegExp(`${CONTRACT_PACKAGE_HASH}.*testnet.*6.*7`)),
    );
  });

  it('refuses an unreadable value, reports it and signs nothing', async () => {
    jest.spyOn(entryPointTypeModule, 'readCep18Decimals').mockResolvedValue(null);
    const log = { reportError: jest.fn() } as unknown as ILogger;
    const { signer } = makeFakeSigner(sender);

    const rejection = send(signer, cep18Token, log);

    await expect(rejection).rejects.toMatchObject({
      reason: 'unverifiedDecimals',
      onChainDecimals: null,
      message: 'errors:unverified-token-decimals',
    });
    expect(signer.getSignedTransaction).not.toHaveBeenCalled();
    expect(mockPutTransaction).not.toHaveBeenCalled();
    expect(log.reportError).toHaveBeenCalledWith(
      expect.any(TransferDecimalsError),
      expect.stringContaining(CONTRACT_PACKAGE_HASH),
    );
  });

  it('refuses an on-chain value above the bound even when the API agrees', async () => {
    jest.spyOn(entryPointTypeModule, 'readCep18Decimals').mockResolvedValue(19);
    const { signer } = makeFakeSigner(sender);

    await expect(send(signer, { ...cep18Token, decimals: 19 })).rejects.toMatchObject({
      reason: 'unverifiedDecimals',
    });
    expect(signer.getSignedTransaction).not.toHaveBeenCalled();
    expect(mockPutTransaction).not.toHaveBeenCalled();
  });

  it.each([
    [2.5, 2],
    [-1, 0],
  ])(
    'refuses API decimals %s against on-chain %s and signs nothing',
    async (apiDecimals, onChain) => {
      jest.spyOn(entryPointTypeModule, 'readCep18Decimals').mockResolvedValue(onChain);
      const { signer } = makeFakeSigner(sender);

      await expect(send(signer, { ...cep18Token, decimals: apiDecimals })).rejects.toMatchObject({
        reason: 'decimalsMismatch',
        apiDecimals,
        onChainDecimals: onChain,
      });
      expect(signer.getSignedTransaction).not.toHaveBeenCalled();
      expect(mockPutTransaction).not.toHaveBeenCalled();
    },
  );

  it('fails with a plain CasperTransactionsError when the node is unreachable', async () => {
    const unreachable = new Error('failed to send http request, details: fetch failed');
    jest.spyOn(entryPointTypeModule, 'readCep18Decimals').mockRejectedValue(unreachable);
    const { signer } = makeFakeSigner(sender);

    const rejection = send(signer);

    await expect(rejection).rejects.not.toBeInstanceOf(TransferDecimalsError);
    await expect(rejection).rejects.toMatchObject({
      name: 'CasperTransactionsError',
      type: 'sendTokenTransfer',
      message: unreachable.message,
    });
    expect(signer.getSignedTransaction).not.toHaveBeenCalled();
    expect(mockPutTransaction).not.toHaveBeenCalled();
  });

  it('does not read decimals when the entry point refuses first', async () => {
    jest
      .spyOn(entryPointTypeModule, 'resolvePackageEntryPoint')
      .mockResolvedValue({ ...RESOLVED_PACKAGE, entryPointType: EntryPointType.Caller });
    const reader = jest.spyOn(entryPointTypeModule, 'readCep18Decimals');
    reader.mockClear();
    const { signer } = makeFakeSigner(sender);

    await expect(send(signer)).rejects.toBeInstanceOf(TransferEntryPointError);
    expect(reader).not.toHaveBeenCalled();
    expect(signer.getSignedTransaction).not.toHaveBeenCalled();
  });

  it('does not read decimals for a native CSPR transfer', async () => {
    const reader = jest.spyOn(entryPointTypeModule, 'readCep18Decimals');
    reader.mockClear();
    const buildSpy = jest.spyOn(txBuildersModule, 'buildCsprTransferTransactions');
    const { signer } = makeFakeSigner(sender);

    await expect(send(signer, { ...CSPR_COIN })).resolves.toBe('submitted');

    expect(reader).not.toHaveBeenCalled();
    expect(buildSpy).toHaveBeenCalledWith(
      expect.objectContaining({ transferAmountMotes: '1500000000' }),
      '2.0.0',
    );
  });

  it('reuses one decimals cache per network', async () => {
    const reader = jest.spyOn(entryPointTypeModule, 'readCep18Decimals');
    reader.mockClear();
    const { signer } = makeFakeSigner(sender);
    const repo = new CasperTransactionsRepository(GrpcUrl);
    const sendOn = (network: 'testnet' | 'mainnet') =>
      repo.sendTokenTransfer({
        token: cep18Token,
        network,
        casperNetworkApiVersion: '2.0.0',
        toPublicKeyHex: recipient,
        amount: '1.5',
        paymentAmount: '2.5',
        signer,
      });

    await sendOn('testnet');
    await sendOn('testnet');
    await sendOn('mainnet');

    const [first, second, third] = reader.mock.calls.map(call => call[3]);
    expect(first).toBeDefined();
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });
});
