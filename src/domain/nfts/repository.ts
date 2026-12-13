import { CasperNetwork, PaginatedResponse } from '../common';
import { INft, NftContentType } from './entities';

export interface INftsRepository {
  getNfts(params: IGetNftsParams): Promise<PaginatedResponse<INft>>;
  /** HEADs `url` for its media type. Sends `CSPR_API_PROXY_HEADERS` only when `withProxyHeader` is `true` (default `false`). */
  deriveNftMediaType(url: string, withProxyHeader?: boolean): Promise<NftContentType>;
}

export interface IGetNftsParams {
  publicKey: string;
  network: CasperNetwork;
  page: number;
  limit?: number;
  withProxyHeader?: boolean;
  withBurned?: boolean;
}
