import {
  CasperNetwork,
  ContractPackageError,
  ContractPackageErrorType,
  CSPR_API_PROXY_HEADERS,
  DataResponse,
  IContractPackageRepository,
  IGetContractPackageParams,
  IHttpDataProvider,
  ILogger,
  isContractPackageError,
} from '../../../domain';
import { IContractPackageCloudResponse } from './types';
import { ContractPackageDto } from '../../dto/contractPackage';
import { Maybe } from '../../../typings';

export * from './types';

export class ContractPackageRepository implements IContractPackageRepository {
  constructor(
    private _httpProvider: IHttpDataProvider,
    private _casperWalletApiUrl: Record<CasperNetwork, string>,
    private _log?: ILogger,
  ) {}

  async getContractPackage({
    contractPackageHash,
    network,
    withProxyHeader = true,
  }: IGetContractPackageParams) {
    try {
      const resp = await this._httpProvider.get<DataResponse<IContractPackageCloudResponse>>({
        url: `${this._casperWalletApiUrl[network]}/contract-packages/${contractPackageHash}`,
        baseURL: '',
        errorType: 'getContractPackageRequest',
        ...(withProxyHeader ? { headers: CSPR_API_PROXY_HEADERS } : {}),
      });

      if (!resp?.data) {
        return null;
      }

      const requestedHash = normalizeHash(contractPackageHash);
      const returnedHash = normalizeHash(resp.data.contract_package_hash);

      if (returnedHash !== requestedHash) {
        this._log?.reportError(
          new Error(`Requested package ${requestedHash}, API returned ${returnedHash}`),
          'ContractPackageRepository.getContractPackage: package hash mismatch',
        );
        return null;
      }

      return new ContractPackageDto(resp.data);
    } catch (e) {
      this._processError(e, 'getContractPackage');
    }
  }

  private _processError(e: unknown, type: ContractPackageErrorType): never {
    if (isContractPackageError(e)) {
      throw e;
    }

    throw new ContractPackageError(e, type);
  }
}

function normalizeHash(hash: Maybe<string> | undefined) {
  return (hash ?? '').toLowerCase().replace(/^(0x|hash-|package-|contract-package-)/, '');
}
