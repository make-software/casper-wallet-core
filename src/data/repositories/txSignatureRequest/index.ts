import {
  CasperNetwork,
  CSPR_API_PROXY_HEADERS,
  DataResponse,
  ICasperRpcOptions,
  IAccountInfoRepository,
  IContractPackage,
  IContractPackageRepository,
  IHttpDataProvider,
  ILogger,
  InvalidTransactionJsonError,
  IPrepareSignatureRequestParams,
  isError,
  isTxSignatureRequestError,
  ITokensRepository,
  ITxSignatureRequest,
  ITxSignatureRequestRepository,
  TxSignatureRequestError,
  TxSignatureRequestErrorType,
} from '../../../domain';
import {
  RpcClient,
  Transaction,
  TransactionError,
  TransactionEntryPointEnum,
  CasperNetworkName,
  AccountIdentifier,
  StateGetAccountInfo,
  Conversions,
  EntryPointType,
} from 'casper-js-sdk';
import { IOdraWasmProxyCloud } from './types';
import { getCasperNetworkByChainName } from '../../../utils';
import { createCasperRpcClient } from '../../../utils/casperSdk/rpcClient';
import {
  createContractEntryPointCaches,
  resolveTxTargetEntryPoint,
} from '../../../utils/casperSdk/entry-point-type';
import {
  checkIsWasmProxyTx,
  getAccountHashesFromTxSignatureRequest,
  getWasmProxyContractPackageHash,
  isUnambiguousTransaction,
  TxSignatureRequestDto,
} from '../../dto';
import { blake2b } from '@noble/hashes/blake2';
import { IEnv } from '../../../domain/env';

export * from './types';

export class TxSignatureRequestRepository implements ITxSignatureRequestRepository {
  constructor(
    private _httpProvider: IHttpDataProvider,
    private _accountInfoRepository: IAccountInfoRepository,
    private _tokensRepository: ITokensRepository,
    private _contractPackageRepository: IContractPackageRepository,
    private _casperWalletApiByEnvUrl: Record<IEnv, string>,
    private _grpcUrl: Record<CasperNetwork, string>,
    private _httpAuthorizationHeader?: string,
    private _log?: ILogger,
    private _rpcOptions: Omit<ICasperRpcOptions, 'authorizationHeader'> = {},
  ) {}

  private _entryPointCache = createContractEntryPointCaches();

  async prepareSignatureRequest({
    transactionJson,
    signingPublicKeyHex,
    withProxyHeader = true,
    env = 'PRODUCTION',
  }: IPrepareSignatureRequestParams): Promise<ITxSignatureRequest> {
    try {
      const tx = parseTransactionJson(transactionJson);

      if (!isUnambiguousTransaction(tx)) {
        throw new InvalidTransactionJsonError(undefined, 'ambiguousVariant');
      }

      const network = getCasperNetworkByChainName(tx.chainName as CasperNetworkName);

      if (!network) {
        return new TxSignatureRequestDto({
          tx,
          network,
          signingPublicKeyHex,
          csprFiatRate: '0',
          accountInfoMap: {},
          contractPackage: null,
          collectionContractPackage: null,
          isWasmProxyOnApi: null,
          rpcAccountInfo: null,
        });
      }

      let csprFiatRate = '0';
      let contractPackage: IContractPackage | null = null;
      let collectionContractPackage: IContractPackage | null = null;
      let rpcSenderAccountInfo: StateGetAccountInfo | null = null;
      let isWasmProxyOnApi = false;

      try {
        const rateResp = await this._tokensRepository.getCsprFiatCurrencyRate({
          network,
          withProxyHeader,
        });
        csprFiatRate = rateResp.rate.toString();
      } catch {}

      try {
        isWasmProxyOnApi = await this._checkIsWasmProxyTx(tx, withProxyHeader, env);
      } catch {}

      try {
        contractPackage = await this._processContractPackage(
          tx,
          network,
          isWasmProxyOnApi,
          withProxyHeader,
        );
      } catch {}

      let targetEntryPointType: EntryPointType | null = null;

      let targetIsLatestPackageVersion = false;
      let targetIsUpgradable = false;

      if (tx.target.stored) {
        try {
          const resolved = await resolveTxTargetEntryPoint(
            tx,
            this._createRpcClient(network, withProxyHeader),
            this._entryPointCache(network),
            this._log,
          );

          targetEntryPointType = resolved?.entryPointType ?? null;
          targetIsUpgradable = resolved?.upgradable ?? false;
          targetIsLatestPackageVersion =
            (resolved?.packageVersion?.isLatest ?? false) && !targetIsUpgradable;
        } catch (e) {
          this._log?.reportError(e, 'Failed to resolve the target entry point');
        }
      }

      const rawSignatureRequest = new TxSignatureRequestDto({
        tx,
        network,
        csprFiatRate,
        signingPublicKeyHex,
        accountInfoMap: {},
        contractPackage,
        collectionContractPackage: null,
        isWasmProxyOnApi,
        rpcAccountInfo: null,
        targetEntryPointType,
        targetIsLatestPackageVersion,
        targetIsUpgradable,
      });

      try {
        collectionContractPackage = await this._processCollectionContractPackage(
          rawSignatureRequest,
          network,
          withProxyHeader,
        );
      } catch {}

      try {
        const accountHashes = getAccountHashesFromTxSignatureRequest(rawSignatureRequest);

        await this._accountInfoRepository.getAccountsInfo({
          network,
          accountHashes,
          withProxyHeader,
        });
      } catch {}

      try {
        const rpcClient = this._createRpcClient(network, withProxyHeader);

        rpcSenderAccountInfo = await rpcClient.getAccountInfo(
          null,
          new AccountIdentifier(undefined, tx.initiatorAddr.publicKey),
        );
      } catch {}

      return new TxSignatureRequestDto({
        tx,
        network,
        signingPublicKeyHex,
        csprFiatRate,
        accountInfoMap: this._accountInfoRepository.getAccountsInfoMapCache(network),
        contractPackage,
        collectionContractPackage,
        rpcAccountInfo: rpcSenderAccountInfo,
        isWasmProxyOnApi,
        targetEntryPointType,
        targetIsLatestPackageVersion,
        targetIsUpgradable,
      });
    } catch (e) {
      if (isError(e)) {
        if (e.message.includes('Serialization error') || e instanceof TransactionError) {
          throw new InvalidTransactionJsonError();
        }
      }

      this._processError(e, 'invalidSignatureRequest');
    }
  }

  private _createRpcClient(network: CasperNetwork, withProxyHeader: boolean): RpcClient {
    return createCasperRpcClient(this._grpcUrl[network], {
      ...this._rpcOptions,
      ...(withProxyHeader ? {} : { referrerMode: 'none' }),
      authorizationHeader: this._httpAuthorizationHeader,
    });
  }

  private async _processContractPackage(
    tx: Transaction,
    network: CasperNetwork,
    isWasmProxyOnApi: boolean,
    withProxyHeader = true,
  ) {
    try {
      if (tx.entryPoint.type === TransactionEntryPointEnum.Custom) {
        return this._processContractPackageFromStoredTarget(tx, network, withProxyHeader);
      } else if (tx.entryPoint.type === TransactionEntryPointEnum.Call) {
        return this._processContractPackageFromWasmProxy(
          tx,
          network,
          isWasmProxyOnApi,
          withProxyHeader,
        );
      }

      return null;
    } catch {
      return null;
    }
  }

  private async _processCollectionContractPackage(
    signatureRequest: ITxSignatureRequest,
    network: CasperNetwork,
    withProxyHeader = true,
  ) {
    try {
      if (
        (signatureRequest.action.type === 'NFT' ||
          signatureRequest.action.type === 'CSPR_MARKET') &&
        signatureRequest.action.collectionHash
      ) {
        return this._contractPackageRepository.getContractPackage({
          contractPackageHash: signatureRequest.action.collectionHash,
          network,
          withProxyHeader,
        });
      }

      return null;
    } catch {
      return null;
    }
  }

  private async _processContractPackageFromWasmProxy(
    tx: Transaction,
    network: CasperNetwork,
    isWasmProxyOnApi: boolean,
    withProxyHeader = true,
  ) {
    try {
      if (!checkIsWasmProxyTx(tx, isWasmProxyOnApi)) {
        return null;
      }

      const contractPackageHash = getWasmProxyContractPackageHash(tx.args)?.toString();

      if (!contractPackageHash) {
        return null;
      }

      return this._contractPackageRepository.getContractPackage({
        contractPackageHash,
        network,
        withProxyHeader,
      });
    } catch {
      return null;
    }
  }

  private async _processContractPackageFromStoredTarget(
    tx: Transaction,
    network: CasperNetwork,
    withProxyHeader = true,
  ) {
    try {
      const contractPackageHash = tx.target.stored?.id?.byPackageHash?.addr?.toHex?.() ?? null;

      if (contractPackageHash) {
        return this._contractPackageRepository.getContractPackage({
          contractPackageHash,
          network,
          withProxyHeader,
        });
      }

      const contractHash = tx.target.stored?.id?.byHash?.toHex?.() ?? null;

      if (!contractHash) {
        return null;
      }

      const rpcClient = this._createRpcClient(network, withProxyHeader);

      const contractKey = `hash-${contractHash}`;
      const result = await rpcClient.getStateItem(null, contractKey, []);
      const contract = result.storedValue.contract;
      const recoveredContractPackageHash = contract?.contractPackageHash?.hash?.toHex?.() ?? null;

      if (recoveredContractPackageHash) {
        return this._contractPackageRepository.getContractPackage({
          contractPackageHash: recoveredContractPackageHash,
          network,
          withProxyHeader,
        });
      }

      return null;
    } catch {
      return null;
    }
  }

  private async _checkIsWasmProxyTx(
    tx: Transaction,
    withProxyHeader = true,
    env: IEnv = 'PRODUCTION',
  ): Promise<boolean> {
    try {
      if (!tx.target.session?.moduleBytes) {
        return false;
      }

      const blake2bHash = Conversions.encodeBase16(
        blake2b(tx.target.session.moduleBytes, { dkLen: 32 }),
      );

      const resp = await this._httpProvider.get<DataResponse<IOdraWasmProxyCloud>>({
        url: `${this._casperWalletApiByEnvUrl[env]}/odra-wasm-proxies/${blake2bHash}`,
        baseURL: '',
        errorType: 'checkWasmProxyRequest',
        ...(withProxyHeader ? { headers: CSPR_API_PROXY_HEADERS } : {}),
      });

      const returnedHash = (resp?.data?.blake2b_hash ?? '').toLowerCase().replace(/^0x/, '');

      return returnedHash === blake2bHash.toLowerCase();
    } catch {
      return false;
    }
  }

  private _processError(e: unknown, type: TxSignatureRequestErrorType): never {
    if (isTxSignatureRequestError(e)) {
      throw e;
    }

    throw new TxSignatureRequestError(e, type);
  }
}

function parseTransactionJson(transactionJson: IPrepareSignatureRequestParams['transactionJson']) {
  try {
    return Transaction.fromJSON(transactionJson);
  } catch {
    throw new InvalidTransactionJsonError(undefined, 'malformed');
  }
}
