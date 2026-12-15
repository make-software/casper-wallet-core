import { RpcClient, Transaction } from 'casper-js-sdk';
import { isBefore, sub } from 'date-fns';
import {
  AlreadySignedError,
  CasperNetwork,
  CasperTransactionsError,
  CasperTransactionsErrorType,
  CSPR_COIN,
  ICasperRpcOptions,
  ICasperTransactionsRepository,
  InvalidDeployError,
  isCasperTransactionsError,
  ISendDelegationParams,
  ISendDexTransactionParams,
  ISendNftTransferParams,
  ISendSignedTransactionParams,
  ISendTokenTransferParams,
  ISignMessageParams,
  ISignTransactionParams,
  ISignTransactionResponse,
  EntryPointAuthorityReason,
  ILogger,
  LedgerError,
  TransferDecimalsError,
  TransferEntryPointError,
} from '../../../domain';
import { getBlockchainAmount } from '../../../utils/common';
import { getCep18DecimalsRefusal } from '../../dto/common';
import { isTransactionSignedBy } from '../../../utils/transactions';
import { createCasperRpcClient } from '../../../utils/casperSdk/rpcClient';
import { getCasperSdkChainName } from '../../../utils/casperSdk/network';
import {
  getNftTransferEntryPoint,
  NftStandardToSdkStandardMap,
} from '../../../utils/casperSdk/cep-nft-transfer';
import {
  createCep18DecimalsCaches,
  createContractEntryPointCaches,
  getEntryPointAuthorityReason,
  readCep18Decimals,
  resolvePackageEntryPoint,
} from '../../../utils/casperSdk/entry-point-type';
import {
  buildAuctionManagerTransactions,
  buildCep18TransferTransactions,
  buildCsprTransferTransactions,
  buildNftTransferTransactions,
  IBuiltCasperTransaction,
} from '../../../utils/casperSdk/tx-builders';

export class CasperTransactionsRepository implements ICasperTransactionsRepository {
  constructor(
    private _grpcUrl: Record<CasperNetwork, string>,
    private _rpcOptions: ICasperRpcOptions = {},
    private _log?: ILogger,
  ) {}

  private _entryPointCache = createContractEntryPointCaches();
  private _decimalsCache = createCep18DecimalsCaches();

  async getNetworkApiVersion(network: CasperNetwork): Promise<string> {
    try {
      const resp = await this._createRpcClient(network).getStatus();

      return resp.apiVersion;
    } catch (e) {
      this._processError(e, 'getNetworkApiVersion');
    }
  }

  private _assertKnownNetwork(network: CasperNetwork): void {
    getCasperSdkChainName(network);
  }

  protected _createRpcClient(network: CasperNetwork): RpcClient {
    return createCasperRpcClient(this._grpcUrl[network], this._rpcOptions);
  }

  /**
   * Node time, falling back to the device clock (logged) when the node cannot be read. Every
   * transfer and delegation is timestamped from this, so a skewed device clock has the node
   * reject them as future-dated or expire them early.
   */
  async getDateForTransaction(network: CasperNetwork): Promise<string> {
    const defaultDate = sub(new Date(), { seconds: 2 });

    try {
      const resp = await this._createRpcClient(network).getStatus();
      const nodeDate = resp.lastProgress.toDate();

      return isBefore(nodeDate, defaultDate) ? defaultDate.toISOString() : nodeDate.toISOString();
    } catch (e) {
      this._log?.reportError(
        e,
        'CasperTransactionsRepository.getDateForTransaction: falling back to the device clock',
      );

      return defaultDate.toISOString();
    }
  }

  async sendTokenTransfer(params: ISendTokenTransferParams): Promise<string> {
    try {
      const {
        token,
        network,
        casperNetworkApiVersion,
        toPublicKeyHex,
        amount,
        paymentAmount,
        memo,
        signer,
      } = params;
      this._assertKnownNetwork(network);
      const timestamp = await this.getDateForTransaction(network);
      const { versionOnlyPinIsBound = true, ...pinned } = token.isNative
        ? {}
        : await this._resolveTransferVersion(
            token.contractPackageHash,
            'transfer',
            network,
            'sendTokenTransfer',
            casperNetworkApiVersion,
          );

      const decimals = token.isNative
        ? CSPR_COIN.decimals
        : await this._readTransferDecimals(token, network, pinned);

      const built = token.isNative
        ? buildCsprTransferTransactions(
            {
              network,
              senderPublicKeyHex: signer.publicKeyHex,
              recipientPublicKeyHex: toPublicKeyHex,
              transferAmountMotes: getBlockchainAmount(amount, CSPR_COIN.decimals),
              memo: memo ?? undefined,
              timestamp,
            },
            casperNetworkApiVersion,
          )
        : buildCep18TransferTransactions(
            {
              network,
              contractPackageHash: token.contractPackageHash,
              senderPublicKeyHex: signer.publicKeyHex,
              recipientPublicKeyHex: toPublicKeyHex,
              transferAmountMotes: getBlockchainAmount(amount, decimals),
              paymentAmountMotes: getBlockchainAmount(paymentAmount, CSPR_COIN.decimals),
              timestamp,
              ...pinned,
            },
            casperNetworkApiVersion,
          );

      return await this._signAndSubmit(built, params, versionOnlyPinIsBound);
    } catch (e) {
      this._processError(e, 'sendTokenTransfer');
    }
  }

  async sendNftTransfer(params: ISendNftTransferParams): Promise<string> {
    try {
      const { nft, network, casperNetworkApiVersion, toPublicKeyHex, paymentAmount, signer } =
        params;
      this._assertKnownNetwork(network);
      const timestamp = await this.getDateForTransaction(network);

      const { versionOnlyPinIsBound, ...pinned } = await this._resolveTransferVersion(
        nft.contractPackageHash,
        getNftTransferEntryPoint(NftStandardToSdkStandardMap[nft.standard]),
        network,
        'sendNftTransfer',
        casperNetworkApiVersion,
      );

      const built = buildNftTransferTransactions(
        {
          network,
          contractPackageHash: nft.contractPackageHash,
          nftStandard: nft.standard,
          ...pinned,
          senderPublicKeyHex: signer.publicKeyHex,
          recipientPublicKeyHex: toPublicKeyHex,
          paymentAmountMotes: getBlockchainAmount(paymentAmount, CSPR_COIN.decimals),
          tokenId: nft.tokenIdType === 'uint' ? nft.tokenId : undefined,
          tokenHash: nft.tokenIdType === 'hash' ? nft.tokenId : undefined,
          timestamp,
        },
        casperNetworkApiVersion,
      );

      return await this._signAndSubmit(built, params, versionOnlyPinIsBound);
    } catch (e) {
      this._processError(e, 'sendNftTransfer');
    }
  }

  async sendDelegation(params: ISendDelegationParams): Promise<string> {
    try {
      const {
        network,
        casperNetworkApiVersion,
        entryPoint,
        stake,
        paymentAmount,
        validatorPublicKeyHex,
        newValidatorPublicKeyHex,
        signer,
      } = params;
      this._assertKnownNetwork(network);
      const timestamp = await this.getDateForTransaction(network);

      const built = buildAuctionManagerTransactions(
        {
          network,
          entryPoint,
          delegatorPublicKeyHex: signer.publicKeyHex,
          validatorPublicKeyHex,
          newValidatorPublicKeyHex,
          amountMotes: getBlockchainAmount(stake, CSPR_COIN.decimals),
          paymentAmountMotes: getBlockchainAmount(paymentAmount, CSPR_COIN.decimals),
          timestamp,
        },
        casperNetworkApiVersion,
      );

      return await this._signAndSubmit(built, params);
    } catch (e) {
      this._processError(e, 'sendDelegation');
    }
  }

  async sendSignedTransaction({
    transaction,
    network,
    casperNetworkApiVersion,
  }: ISendSignedTransactionParams): Promise<string> {
    try {
      const rpcClient = this._createRpcClient(network);

      if (casperNetworkApiVersion.startsWith('2.')) {
        const resp = await rpcClient.putTransaction(transaction);

        if (!resp) {
          throw new InvalidDeployError('errors:deploy-rpc-error');
        }

        return resp.transactionHash.toHex();
      }

      const deploy = transaction.getDeploy();

      if (!deploy) {
        throw new InvalidDeployError('errors:deploy-rpc-error');
      }

      const resp = await rpcClient.putDeploy(deploy);

      if (!resp) {
        throw new InvalidDeployError('errors:deploy-rpc-error');
      }

      return resp.deployHash.toHex();
    } catch (e) {
      this._processError(e, 'sendSignedTransaction');
    }
  }

  async sendDexTransaction({ built, network, signer }: ISendDexTransactionParams): Promise<string> {
    try {
      const rpcClient = this._createRpcClient(network);

      if (built.deploy) {
        const signed = await signer.getSignedTransaction(Transaction.fromDeploy(built.deploy), {
          fallbackDeploy: built.deploy,
        });
        const deploy = signed.getDeploy();

        if (!deploy) {
          throw new InvalidDeployError('errors:deploy-rpc-error');
        }

        const resp = await rpcClient.putDeploy(deploy);

        if (!resp) {
          throw new InvalidDeployError('errors:deploy-rpc-error');
        }

        return resp.deployHash.toHex();
      }

      if (!built.transaction) {
        throw new InvalidDeployError('errors:deploy-rpc-error');
      }

      const signed = await signer.getSignedTransaction(built.transaction);
      const resp = await rpcClient.putTransaction(signed);

      if (!resp) {
        throw new InvalidDeployError('errors:deploy-rpc-error');
      }

      return resp.transactionHash.toHex();
    } catch (e) {
      this._processError(e, 'sendDexTransaction');
    }
  }

  async signTransaction({
    transaction,
    signer,
  }: ISignTransactionParams): Promise<ISignTransactionResponse> {
    try {
      if (isTransactionSignedBy(transaction, signer.publicKeyHex)) {
        throw new AlreadySignedError();
      }

      return await signer.signTransaction(transaction);
    } catch (e) {
      this._processError(e, 'signTransaction');
    }
  }

  async signMessage({ message, signer }: ISignMessageParams): Promise<Uint8Array> {
    try {
      return await signer.signMessage(message);
    } catch (e) {
      this._processError(e, 'signMessage');
    }
  }

  private async _resolveTransferVersion(
    contractPackageHash: string,
    entryPoint: string,
    network: CasperNetwork,
    errorType: 'sendTokenTransfer' | 'sendNftTransfer',
    casperNetworkApiVersion: string,
  ): Promise<{
    contractVersion: number;
    protocolVersionMajor: number;
    versionOnlyPinIsBound: boolean;
  }> {
    const resolved = await resolvePackageEntryPoint(
      contractPackageHash,
      entryPoint,
      this._createRpcClient(network),
      this._entryPointCache(network),
      this._log,
    );
    const reason = getEntryPointAuthorityReason(resolved?.entryPointType);
    const refuse = (refusal: EntryPointAuthorityReason, cause: string): never => {
      const error = new TransferEntryPointError(refusal, errorType);
      this._log?.reportError(
        error,
        `${errorType} refused: ${cause} (package ${contractPackageHash}, entry point ${entryPoint}, ${network})`,
      );
      throw error;
    };

    if (!resolved) {
      return refuse('unverifiedEntryPoint', 'entry point could not be resolved');
    }

    if (reason) {
      return refuse(reason, `${resolved.entryPointType} entry point`);
    }

    if (!resolved.versionOnlyPinIsBound && !casperNetworkApiVersion.startsWith('2.')) {
      return refuse(
        'unverifiedEntryPoint',
        `version ${resolved.contractVersion} is not bound by a version-only pin on API ${casperNetworkApiVersion}`,
      );
    }

    return {
      contractVersion: resolved.contractVersion,
      protocolVersionMajor: resolved.protocolVersionMajor,
      versionOnlyPinIsBound: resolved.versionOnlyPinIsBound,
    };
  }

  private async _readTransferDecimals(
    token: ISendTokenTransferParams['token'],
    network: CasperNetwork,
    pinned: Partial<{ contractVersion: number; protocolVersionMajor: number }>,
  ): Promise<number> {
    const { contractVersion, protocolVersionMajor } = pinned;
    const onChain = await readCep18Decimals(
      token.contractPackageHash,
      contractVersion !== undefined && protocolVersionMajor !== undefined
        ? { contractVersion, protocolVersionMajor }
        : null,
      this._createRpcClient(network),
      this._decimalsCache(network),
      this._log,
    );
    const reason = getCep18DecimalsRefusal(token.decimals, onChain);

    if (reason || onChain === null) {
      const error = new TransferDecimalsError(
        reason ?? 'unverifiedDecimals',
        token.decimals,
        onChain,
      );
      this._log?.reportError(
        error,
        `sendTokenTransfer refused: ${reason} (package ${token.contractPackageHash}, ${network}, API decimals ${token.decimals}, on-chain decimals ${onChain})`,
      );
      throw error;
    }

    return onChain;
  }

  private async _signAndSubmit(
    built: IBuiltCasperTransaction,
    params: Pick<ISendTokenTransferParams, 'signer' | 'network' | 'casperNetworkApiVersion'>,
    keepFallbackDeploy = true,
  ): Promise<string> {
    const signedTx = await params.signer.getSignedTransaction(
      built.transaction,
      keepFallbackDeploy ? { fallbackDeploy: built.fallbackDeploy } : undefined,
    );

    return this.sendSignedTransaction({
      transaction: signedTx,
      network: params.network,
      casperNetworkApiVersion: params.casperNetworkApiVersion,
    });
  }

  protected _processError(e: unknown, type: CasperTransactionsErrorType): never {
    if (
      isCasperTransactionsError(e) ||
      e instanceof InvalidDeployError ||
      e instanceof LedgerError
    ) {
      throw e;
    }

    throw new CasperTransactionsError(e, type);
  }
}
