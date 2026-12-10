import {
  CasperNetwork,
  ContractPackageError,
  ContractPackageErrorType,
  CSPR_API_PROXY_HEADERS,
  DataResponse,
  IContractPackageRepository,
  IGetContractPackageParams,
  IHttpDataProvider,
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

      if (
        !resp?.data ||
        normalizeHash(resp.data.contract_package_hash) !== normalizeHash(contractPackageHash)
      ) {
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
  return (hash ?? '').toLowerCase().replace(/^(0x|hash-|contract-package-)/, '');
}
