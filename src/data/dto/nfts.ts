import { getUniqueId } from '../../utils';
import {
  CACHE_TTL,
  IMAGE_WIDTH,
  INft,
  INftMetadata,
  NftStandard,
  NftTokenIdType,
  RETINA_SCALE,
} from '../../domain';
import type { IApiNft, ImageProxyUrlProps, NFtMetadataEntry } from '../repositories';
import { Maybe } from '../../typings';

/** Longest NFT metadata value kept whole; a longer one is cut to this length plus '…' and is never a preview URL. */
export const NFT_METADATA_VALUE_MAX_LENGTH = 10_000;

const capMetadataValue = ([key, value]: NFtMetadataEntry): NFtMetadataEntry => [
  key,
  value.length > NFT_METADATA_VALUE_MAX_LENGTH
    ? value.slice(0, NFT_METADATA_VALUE_MAX_LENGTH) + '…'
    : value,
];

export class NftDto implements INft {
  constructor(apiNft?: Partial<IApiNft>) {
    this.id = apiNft?.contract_package_hash
      ? `${apiNft?.contract_package_hash}${apiNft?.token_id}`
      : getUniqueId();
    this.tokenId = apiNft?.token_id ?? '';
    this.tokenIdType =
      Number(apiNft?.contract_package?.metadata?.identifier_mode) === 1 ? 'hash' : 'uint';
    this.trackingId = apiNft?.tracking_id ?? '';
    this.standard = mapNftStandard[apiNft?.token_standard_id ?? 1];
    this.contractPackageHash = apiNft?.contract_package_hash ?? '';
    this.contractPackageIcon = apiNft?.contract_package?.icon_url ?? null;
    this.contactName = apiNft?.contract_package?.name ?? '';
    this.ownerReverseLookupMode = Boolean(
      apiNft?.contract_package?.metadata?.owner_reverse_lookup_mode ?? false,
    );
    this.timestamp = apiNft?.timestamp ?? '';
    const metadataEntries = getNftTokenMetadataWithLinks(apiNft);
    this.metadata = Object.fromEntries(metadataEntries.map(capMetadataValue));
    this.previewUrl = getPreviewUrl(metadataEntries);
    this.proxyPreviewUrl = getImageProxyUrl(this.previewUrl);
  }

  id: string;
  tokenId: string;
  tokenIdType: NftTokenIdType;
  trackingId: string;
  standard: NftStandard;
  contractPackageHash: string;
  contractPackageIcon: Maybe<string>;
  contactName: string;
  ownerReverseLookupMode: boolean;
  timestamp: string;
  metadata: INftMetadata;
  previewUrl: Maybe<string>;
  proxyPreviewUrl: Maybe<string>;
}

export const stringifyEntryValue = ([key, value]: [
  key: string,
  value: unknown,
]): NFtMetadataEntry => {
  return [key.trim(), typeof value === 'string' ? value : JSON.stringify(value)];
};

export const convertIpfsSourceAsLink = ([key, value]: NFtMetadataEntry): NFtMetadataEntry => {
  const isIpfsKey = new RegExp('ipfs', 'gi').test(key);
  const isIpfsValue = new RegExp('ipfs://', 'gi').test(value);
  const isLinkValue = new RegExp('http://|https://', 'gi').test(value);

  const getValue = () => {
    if (isIpfsValue) {
      return value.replace('ipfs://', 'https://ipfs.io/ipfs/');
    }

    if (isIpfsKey) {
      return isLinkValue ? value : 'https://ipfs.io/ipfs/' + value;
    }

    return value;
  };

  return [key, getValue()];
};

export const getNonObjectsEntryValue = ([, value]: NFtMetadataEntry) => {
  try {
    const parsed = JSON.parse(value);

    return !(parsed && typeof parsed === 'object');
  } catch {
    return true;
  }
};

export const getNftTokenMetadataWithLinks = (nftToken?: Maybe<Partial<IApiNft>>) => {
  if (!nftToken) {
    return [];
  }

  const onChain = nftToken?.onchain_metadata ?? {};
  const offChain = nftToken?.offchain_metadata ?? {};

  // Order here is important
  return [...Object.entries(offChain), ...Object.entries(onChain)]
    .map(stringifyEntryValue)
    .map(convertIpfsSourceAsLink)
    .filter(getNonObjectsEntryValue);
};

const KNOWN_IMAGE_KEY = /pictureIpfs|image|imageUrl|image_url|asset|ipfs_url|token_uri/i;
const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'svg', 'gif'];

const hasImageExtension = (value: string): boolean => {
  let pathname: string;
  try {
    pathname = new URL(value, 'https://placeholder.invalid/').pathname;
  } catch {
    return false;
  }
  const name = pathname.slice(pathname.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 && IMAGE_EXTENSIONS.includes(name.slice(dot + 1).toLowerCase());
};

export const findMediaPreview = ([key, value]: NFtMetadataEntry): boolean =>
  value.length <= NFT_METADATA_VALUE_MAX_LENGTH &&
  (KNOWN_IMAGE_KEY.test(key) || hasImageExtension(value));

export const getImageProxyUrl = (
  url?: Maybe<string>,
  { ttl, width }: ImageProxyUrlProps = {
    ttl: CACHE_TTL,
    width: IMAGE_WIDTH * RETINA_SCALE,
  },
) => {
  if (!url) {
    return null;
  }

  return `https://image-proxy-cdn.make.services/${width},fit,ttl${ttl}/${url}`;
};

const getPreviewUrl = (nftTokenMetadataWithLinks?: NFtMetadataEntry[]) =>
  nftTokenMetadataWithLinks?.find(findMediaPreview)?.[1] ?? null;

export const NFTTokenStandards = {
  CEP47: 1,
  CEP78: 2,
  CEP95: 3,
};

export const mapNftStandard: Record<number, NftStandard> = {
  [NFTTokenStandards.CEP47]: 'CEP47',
  [NFTTokenStandards.CEP78]: 'CEP78',
  [NFTTokenStandards.CEP95]: 'CEP95',
};
