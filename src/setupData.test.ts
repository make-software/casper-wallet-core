import axios, { AxiosHeaders, InternalAxiosRequestConfig } from 'axios';

import { setupDataRepositories } from './setupData';
import { CasperWalletApiByEnvUrl, CasperWalletApiByNetworkUrl } from './domain';

const PUBLIC_KEY = '0106956df3aba7115e28271d053205ec7f33cab259f8e2da2f38150f0ece65a2a8';
const EXTERNAL = 'https://media.example.org/a.png';

const BODY = {
  countries: [],
  defaultCountry: 'US',
  currencies: [{ id: 'USD' }],
  defaultCurrency: 'USD',
  defaultAmount: '100',
  availableProviders: [],
  fiatAmount: 100,
  cryptoAmount: 1000,
  cryptoCurrency: 'CSPR',
  isCryptoChanged: false,
  fiatCurrency: 'USD',
  location: 'https://x',
  provider: 'p',
  item_count: 0,
  page_count: 0,
  pages: [],
  data: [],
};

const sent: InternalAxiosRequestConfig[] = [];
const originalAdapter = axios.defaults.adapter;

const header = (config: InternalAxiosRequestConfig, name: string) =>
  AxiosHeaders.from(config.headers).get(name) ?? undefined;
const urlOf = (config: InternalAxiosRequestConfig) => axios.getUri(config);

beforeEach(() => {
  sent.length = 0;
  axios.defaults.adapter = async config => {
    sent.push(config);
    return {
      data: BODY,
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'image/png' },
      config,
    };
  };
});

afterEach(() => {
  axios.defaults.adapter = originalAdapter;
});

describe('setupDataRepositories Authorization scope', () => {
  it('sends no Authorization on the NFT media probe to an external URL', async () => {
    const { nftsRepository } = setupDataRepositories({ httpAuthorizationHeader: 'Bearer t' });
    await nftsRepository.deriveNftMediaType(EXTERNAL);
    expect(sent).toHaveLength(1);
    expect(urlOf(sent[0])).toBe(EXTERNAL);
    expect(header(sent[0], 'Authorization')).toBeUndefined();
  });

  it('sends no wallet credential on any on-ramp request', async () => {
    const { onRampRepository } = setupDataRepositories({ httpAuthorizationHeader: 'Bearer t' });
    await onRampRepository.getOnRampCountriesAndCurrencies();
    await onRampRepository.getOnRampProviders({
      cryptoCurrency: 'CSPR',
      fiatCurrency: 'USD',
      fiatAmount: '100',
      country: 'US',
    } as never);
    await onRampRepository.getProviderLocation({} as never);
    expect(sent).toHaveLength(3);
    sent.forEach(config => {
      expect(urlOf(config).startsWith('https://onramp-api.cspr.click/api/')).toBe(true);
      expect(header(config, 'Authorization')).toBeUndefined();
    });
  });

  it('still sends the credential to the wallet API', async () => {
    const { nftsRepository } = setupDataRepositories({ httpAuthorizationHeader: 'Bearer t' });
    await nftsRepository.getNfts({ network: 'mainnet', publicKey: PUBLIC_KEY, page: 1 });
    expect(urlOf(sent[0]).startsWith(CasperWalletApiByNetworkUrl.mainnet)).toBe(true);
    expect(header(sent[0], 'Authorization')).toBe('Bearer t');
  });

  it('sends the credential to a configured wallet-API network URL', async () => {
    const { nftsRepository } = setupDataRepositories({
      httpAuthorizationHeader: 'Bearer t',
      casperWalletApiByNetworkUrl: {
        ...CasperWalletApiByNetworkUrl,
        mainnet: 'https://wallet.custom.io',
      },
    });
    await nftsRepository.getNfts({ network: 'mainnet', publicKey: PUBLIC_KEY, page: 1 });
    expect(urlOf(sent[0]).startsWith('https://wallet.custom.io/')).toBe(true);
    expect(header(sent[0], 'Authorization')).toBe('Bearer t');
  });

  it('sends the credential to a configured wallet-API env URL', async () => {
    const { appEventsRepository } = setupDataRepositories({
      httpAuthorizationHeader: 'Bearer t',
      casperWalletApiByEnvUrl: { ...CasperWalletApiByEnvUrl, PRODUCTION: 'https://env.custom.io' },
    });
    await appEventsRepository.getMarketingEvents();
    expect(urlOf(sent[0]).startsWith('https://env.custom.io/')).toBe(true);
    expect(header(sent[0], 'Authorization')).toBe('Bearer t');
  });

  it('sends no Authorization to the default wallet hosts once custom URLs replace them', async () => {
    const { httpDataProvider } = setupDataRepositories({
      httpAuthorizationHeader: 'Bearer t',
      casperWalletApiByNetworkUrl: {
        ...CasperWalletApiByNetworkUrl,
        mainnet: 'https://wallet.custom.io',
      },
      casperWalletApiByEnvUrl: { ...CasperWalletApiByEnvUrl, PRODUCTION: 'https://env.custom.io' },
    });
    await httpDataProvider.get({
      url: 'https://api.mainnet.casperwallet.io/x',
      errorType: 'unspecified',
    });
    expect(sent).toHaveLength(1);
    expect(urlOf(sent[0])).toBe('https://api.mainnet.casperwallet.io/x');
    expect(header(sent[0], 'Authorization')).toBeUndefined();
  });

  it('applies a credential set after setup to the wallet API only', async () => {
    const { httpDataProvider, nftsRepository } = setupDataRepositories();
    httpDataProvider.setAuthHeader('Bearer later');
    await nftsRepository.getNfts({ network: 'mainnet', publicKey: PUBLIC_KEY, page: 1 });
    await nftsRepository.deriveNftMediaType(EXTERNAL);
    expect(sent).toHaveLength(2);
    expect(header(sent[0], 'Authorization')).toBe('Bearer later');
    expect(urlOf(sent[1])).toBe(EXTERNAL);
    expect(header(sent[1], 'Authorization')).toBeUndefined();
  });
});

describe('deriveNftMediaType proxy header', () => {
  it('sends no Referer to the media host by default', async () => {
    const { nftsRepository } = setupDataRepositories();
    await nftsRepository.deriveNftMediaType(EXTERNAL);
    expect(header(sent[0], 'Referer')).toBeUndefined();
  });

  it('sends the proxy Referer when asked explicitly', async () => {
    const { nftsRepository } = setupDataRepositories();
    await nftsRepository.deriveNftMediaType(EXTERNAL, true);
    expect(header(sent[0], 'Referer')).toBe('https://casperwallet.io');
  });

  it('sends no Referer when opted out', async () => {
    const { nftsRepository } = setupDataRepositories();
    await nftsRepository.deriveNftMediaType(EXTERNAL, false);
    expect(header(sent[0], 'Referer')).toBeUndefined();
  });

  it('keeps the proxy Referer on wallet-API NFT listing', async () => {
    const { nftsRepository } = setupDataRepositories();
    await nftsRepository.getNfts({ network: 'mainnet', publicKey: PUBLIC_KEY, page: 1 });
    expect(header(sent[0], 'Referer')).toBe('https://casperwallet.io');
  });

  it('still returns the media content type', async () => {
    const { nftsRepository } = setupDataRepositories();
    expect(await nftsRepository.deriveNftMediaType(EXTERNAL)).toBe('image/png');
  });
});
