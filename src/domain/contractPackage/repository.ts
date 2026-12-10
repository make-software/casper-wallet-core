import { Network } from '../common';
import { IContractPackage } from './entities';
import { Maybe } from '../../typings';

export interface IContractPackageRepository {
  /** Null when the API has no data or answers for a package other than `contractPackageHash`. */
  getContractPackage(params: IGetContractPackageParams): Promise<Maybe<IContractPackage>>;
}

export interface IGetContractPackageParams {
  contractPackageHash: string;
  network: Network;
  withProxyHeader?: boolean;
}
