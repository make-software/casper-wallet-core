import axios, { AxiosHeaders, InternalAxiosRequestConfig } from 'axios';

import { HttpDataProvider } from './http';
import { CasperWalletApiByEnvUrl, CasperWalletApiByNetworkUrl } from '../../../domain';

const WALLET = 'https://api.mainnet.casperwallet.io';
const EXTERNAL = 'https://media.example.org/a.png';

const sent: InternalAxiosRequestConfig[] = [];
const originalAdapter = axios.defaults.adapter;

const authOf = (config: InternalAxiosRequestConfig) =>
  AxiosHeaders.from(config.headers).get('Authorization') ?? undefined;

const withAuth = (options?: ConstructorParameters<typeof HttpDataProvider>[1]) => {
  const http = new HttpDataProvider(null, options);
  http.setAuthHeader('Bearer t');
  return http;
};

beforeEach(() => {
  sent.length = 0;
  axios.defaults.adapter = async config => {
    sent.push(config);
    return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
  };
});

afterEach(() => {
  axios.defaults.adapter = originalAdapter;
});

describe('HttpDataProvider Authorization scope', () => {
  it('sends no Authorization when no credential was set', async () => {
    const http = new HttpDataProvider(null);
    await http.get({ url: `${WALLET}/accounts`, errorType: 'unspecified' });
    expect(authOf(sent[0])).toBeUndefined();
  });

  it('sends the credential to a wallet-API origin', async () => {
    const http = withAuth();
    await http.get({ url: `${WALLET}/accounts`, errorType: 'unspecified' });
    expect(authOf(sent[0])).toBe('Bearer t');
  });

  it('sends the credential to every default wallet-API origin', async () => {
    const http = withAuth();
    const origins = [
      ...Object.values(CasperWalletApiByNetworkUrl),
      ...Object.values(CasperWalletApiByEnvUrl),
    ];
    for (const origin of origins) {
      await http.get({ url: `${origin}/x`, errorType: 'unspecified' });
    }
    expect(sent.map(authOf)).toEqual(origins.map(() => 'Bearer t'));
  });

  it('sends no credential on a HEAD to an external media URL', async () => {
    const http = withAuth();
    await http.head({ url: EXTERNAL, errorType: 'unspecified' });
    expect(authOf(sent[0])).toBeUndefined();
  });

  it('sends no credential on the on-ramp POST', async () => {
    const http = withAuth();
    await http.post({
      url: 'https://onramp-api.cspr.click/api/options',
      errorType: 'unspecified',
    });
    expect(authOf(sent[0])).toBeUndefined();
  });

  it('sends no credential on any verb to an external host', async () => {
    const http = withAuth();
    const url = 'https://media.example.org/x';
    const args = { url, errorType: 'unspecified' } as const;
    await http.get(args);
    await http.post(args);
    await http.put(args);
    await http.patch(args);
    await http.delete(args);
    await http.head(args);
    expect(sent.map(c => c.method)).toEqual(['get', 'post', 'put', 'patch', 'delete', 'head']);
    expect(sent.map(authOf)).toEqual(sent.map(() => undefined));
  });

  it.each([
    'https://api.mainnet.casperwallet.io.evil.org/x',
    'https://evil.org/https://api.mainnet.casperwallet.io/x',
    'https://api.mainnet.casperwallet.io@evil.org/x',
    'http://api.mainnet.casperwallet.io/x',
    'https://api.mainnet.casperwallet.io:8443/x',
    'https://api.mainnet.casperwallet.io\\@evil.org/x',
    'https://api.mainnet.casperwallet.io\t@evil.org/x',
    'https://api.mainnet.casperwallet.io%2F@evil.org/x',
  ])('sends no credential to the lookalike %s', async url => {
    const http = withAuth();
    await http.get({ url, errorType: 'unspecified' });
    expect(authOf(sent[0])).toBeUndefined();
  });

  it('sends the credential for a relative URL with a per-request baseURL', async () => {
    const http = withAuth();
    await http.get({ url: '/accounts', baseURL: WALLET, errorType: 'unspecified' });
    expect(authOf(sent[0])).toBe('Bearer t');
  });

  it('sends the credential for a relative URL with setUpBaseUrl', async () => {
    const http = withAuth();
    http.setUpBaseUrl(WALLET);
    await http.get({ url: '/accounts', errorType: 'unspecified' });
    expect(authOf(sent[0])).toBe('Bearer t');
  });

  it('dispatches a relative URL with no base without a credential', async () => {
    const http = withAuth();
    await http.get({ url: '/accounts', errorType: 'unspecified' });
    expect(sent).toHaveLength(1);
    expect(authOf(sent[0])).toBeUndefined();
  });

  it('sends no credential after removeAuthHeader', async () => {
    const http = withAuth();
    http.removeAuthHeader();
    await http.get({ url: `${WALLET}/x`, errorType: 'unspecified' });
    expect(authOf(sent[0])).toBeUndefined();
  });

  it('uses the latest credential after a replacement', async () => {
    const http = new HttpDataProvider(null);
    http.setAuthHeader('Bearer a');
    http.setAuthHeader('Bearer b');
    await http.get({ url: `${WALLET}/x`, errorType: 'unspecified' });
    expect(authOf(sent[0])).toBe('Bearer b');
  });

  it('sends no credential for an empty value', async () => {
    const http = new HttpDataProvider(null);
    http.setAuthHeader('');
    await http.get({ url: `${WALLET}/x`, errorType: 'unspecified' });
    expect(authOf(sent[0])).toBeUndefined();
  });

  it('clears a previously set credential when given an empty value', async () => {
    const http = withAuth();
    http.setAuthHeader('');
    await http.get({ url: `${WALLET}/x`, errorType: 'unspecified' });
    expect(authOf(sent[0])).toBeUndefined();
  });

  it('sends the credential where the URL getters are not implemented', async () => {
    const NativeURL = globalThis.URL;
    globalThis.URL = class {
      get origin(): string {
        throw new Error('URL.origin is not implemented');
      }
      get protocol(): string {
        throw new Error('URL.protocol is not implemented');
      }
    } as unknown as typeof URL;
    try {
      const http = withAuth();
      await http.get({ url: `${WALLET}/x`, errorType: 'unspecified' });
      expect(authOf(sent[0])).toBe('Bearer t');
    } finally {
      globalThis.URL = NativeURL;
    }
  });

  it.each([
    ['https://API.Mainnet.CasperWallet.io/x', 'Bearer t'],
    ['HTTPS://api.mainnet.casperwallet.io/x', 'Bearer t'],
    ['https://api.mainnet.casperwallet.io:443/x', 'Bearer t'],
    ['https://api.mainnet.casperwallet.io?q=1', 'Bearer t'],
    ['https://api.mainnet.casperwallet.io', 'Bearer t'],
    ['https://api.mainnet.casperwallet.io./x', undefined],
  ])('matches %s by origin', async (url, expected) => {
    const http = withAuth();
    await http.get({ url, errorType: 'unspecified' });
    expect(authOf(sent[0])).toBe(expected);
  });

  it('honours a custom allow-list', async () => {
    const http = withAuth({ authorizedOrigins: ['https://wallet.custom.io/api'] });
    await http.get({ url: 'https://wallet.custom.io/v1/x', errorType: 'unspecified' });
    await http.get({ url: `${WALLET}/x`, errorType: 'unspecified' });
    expect(sent.map(authOf)).toEqual(['Bearer t', undefined]);
  });

  it('sends no credential with an empty allow-list', async () => {
    const http = withAuth({ authorizedOrigins: [] });
    await http.get({ url: `${WALLET}/x`, errorType: 'unspecified' });
    expect(authOf(sent[0])).toBeUndefined();
  });

  it('ignores junk allow-list entries', async () => {
    const make = () =>
      withAuth({ authorizedOrigins: ['', 'not a url', 'ipfs://x', 'https://wallet.custom.io'] });
    expect(make).not.toThrow();
    await make().get({ url: 'https://wallet.custom.io/x', errorType: 'unspecified' });
    expect(authOf(sent[0])).toBe('Bearer t');
  });

  it('keeps a caller-supplied Authorization on an external request', async () => {
    const http = withAuth();
    await http.get({
      url: 'https://media.example.org/x',
      headers: { Authorization: 'Basic c' },
      errorType: 'unspecified',
    });
    expect(authOf(sent[0])).toBe('Basic c');
  });

  it('keeps a caller-supplied Authorization on a wallet-API request', async () => {
    const http = withAuth();
    await http.get({
      url: `${WALLET}/x`,
      headers: { Authorization: 'Basic c' },
      errorType: 'unspecified',
    });
    expect(authOf(sent[0])).toBe('Basic c');
  });
});
