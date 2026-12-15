import { TxSignatureRequestRepository } from './index';
import { AccountInfoRepository } from '../accountInfo';
import { TokensRepository } from '../tokens';
import { ContractPackageRepository } from '../contractPackage';
import { createMockHttpProvider } from '../../../__test-utils__';
import * as fs from 'fs';
import * as path from 'path';
import { blake2b } from '@noble/hashes/blake2';
import {
  Args,
  ContractCallBuilder,
  Conversions,
  Deploy,
  DeployHeader,
  ExecutableDeployItem,
  PublicKey,
  Transaction,
  TransactionV1,
} from 'casper-js-sdk';
import {
  CasperWalletApiByEnvUrl,
  CasperWalletApiByNetworkUrl,
  GrpcUrl,
  InvalidTransactionJsonError,
  TxSignatureRequestError,
} from '../../../domain';

const SIGNING_KEY = '0106956df3aba7115e28271d053205ec7f33cab259f8e2da2f38150f0ece65a2a8';

const NATIVE_TRANSFER_TX = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, '../../../__fixtures__/transactions/cspr-native-transfer.json'),
    'utf8',
  ),
);

const WASM_PROXY_TX = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, '../../../__fixtures__/transactions/wasm-proxy.json'),
    'utf8',
  ),
);

const WASM_PROXY_SIGNING_KEY = '01b516ab20756667b085b50da25c657f040216b5a8a3e9f78fc9536de2a2c33183';

const H = Conversions.encodeBase16(
  blake2b(Transaction.fromJSON(WASM_PROXY_TX).target.session!.moduleBytes, { dkLen: 32 }),
);

describe('TxSignatureRequestRepository', () => {
  const buildRepo = () => {
    const http = createMockHttpProvider();
    const accountInfoRepository = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl);
    const tokensRepository = new TokensRepository(http, CasperWalletApiByNetworkUrl);
    const contractPackageRepository = new ContractPackageRepository(
      http,
      CasperWalletApiByNetworkUrl,
    );
    const repo = new TxSignatureRequestRepository(
      http,
      accountInfoRepository,
      tokensRepository,
      contractPackageRepository,
      CasperWalletApiByEnvUrl,
      GrpcUrl,
    );
    return { repo, http, accountInfoRepository };
  };

  it('throws TxSignatureRequestError for invalid transaction JSON', async () => {
    const { repo } = buildRepo();

    await expect(
      repo.prepareSignatureRequest({
        transactionJson: '{not valid}' as never,
        signingPublicKeyHex: SIGNING_KEY,
      }),
    ).rejects.toBeInstanceOf(TxSignatureRequestError);
  });

  it.each([
    ['null', null],
    ['an empty object', {}],
    ['an unparseable string', '{not valid}'],
  ])('rejects %s as malformed transaction JSON', async (_, transactionJson) => {
    const { repo } = buildRepo();

    const rejection = repo.prepareSignatureRequest({
      transactionJson: transactionJson as never,
      signingPublicKeyHex: SIGNING_KEY,
    });

    await expect(rejection).rejects.toBeInstanceOf(InvalidTransactionJsonError);
  });

  it('keeps the proxy header off the nested accounts lookup', async () => {
    const { repo, accountInfoRepository } = buildRepo();
    const accountsSpy = jest.spyOn(accountInfoRepository, 'getAccountsInfo').mockResolvedValue({});
    // The sender lookup that follows talks to a node over RPC; keep the test off the network.
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));

    await repo.prepareSignatureRequest({
      transactionJson: NATIVE_TRANSFER_TX,
      signingPublicKeyHex: SIGNING_KEY,
      withProxyHeader: false,
    });

    expect(accountsSpy).toHaveBeenCalledWith(expect.objectContaining({ withProxyHeader: false }));
  });

  it('reads the account-info cache of the transaction network', async () => {
    const { repo, accountInfoRepository } = buildRepo();
    const fetchAccounts = jest
      .spyOn(accountInfoRepository, 'getAccountsInfo')
      .mockResolvedValue({});
    const scoped = jest.spyOn(accountInfoRepository, 'getAccountsInfoMapCache').mockReturnValue({});
    const deprecated = jest.spyOn(accountInfoRepository, 'accountsInfoMapCache', 'get');
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));

    await repo.prepareSignatureRequest({
      transactionJson: NATIVE_TRANSFER_TX,
      signingPublicKeyHex: SIGNING_KEY,
    });

    expect(scoped).toHaveBeenCalledWith('testnet');
    expect(deprecated).not.toHaveBeenCalled();
    expect(fetchAccounts.mock.invocationCallOrder[0]).toBeLessThan(
      scoped.mock.invocationCallOrder[0],
    );
  });

  describe('a transaction item that sets more than one variant', () => {
    const sender = PublicKey.fromHex('01' + '11'.repeat(32));
    const STORED_BY_NAME = { name: 'token', entry_point: 'transfer', args: [] };

    const deployJson = (chainName = 'casper-test') => {
      const header = DeployHeader.default();
      header.account = sender;
      header.chainName = chainName;
      return Deploy.toJSON(
        Deploy.makeDeploy(
          header,
          ExecutableDeployItem.standardPayment('1000000000000'),
          ExecutableDeployItem.newModuleBytes(new Uint8Array([0, 97, 115, 109]), Args.fromMap({})),
        ),
      ) as any;
    };

    const v1Json = () =>
      new ContractCallBuilder()
        .byHash('aa'.repeat(32))
        .entryPoint('transfer')
        .from(sender)
        .chainName('casper-test')
        .payment(2_500_000_000, 1)
        .runtimeArgs(Args.fromMap({}))
        .build()
        .toJSON() as any;

    const sdkParse = (json: any) => () =>
      json.header ? Deploy.fromJSON(json) : TransactionV1.fromJSON(json);

    it.each([
      [
        'a Deploy session with ModuleBytes and StoredContractByName',
        () => {
          const json = deployJson();
          json.session.StoredContractByName = STORED_BY_NAME;
          return json;
        },
      ],
      [
        'a Deploy payment with ModuleBytes and StoredContractByName',
        () => {
          const json = deployJson();
          json.payment.StoredContractByName = STORED_BY_NAME;
          return json;
        },
      ],
      [
        'a Deploy on a chain the library does not know',
        () => {
          const json = deployJson('casper-net-1');
          json.session.StoredContractByName = STORED_BY_NAME;
          return json;
        },
      ],
      [
        'a TransactionV1 pricing mode with PaymentLimited and Fixed',
        () => {
          const json = v1Json();
          json.payload.pricing_mode.Fixed = {
            gas_price_tolerance: 1,
            additional_computation_factor: 0,
          };
          return json;
        },
      ],
      [
        'a TransactionV1 stored target with ByHash and ByName',
        () => {
          const json = v1Json();
          json.payload.fields.target.Stored.id.ByName = 'token';
          return json;
        },
      ],
    ])('rejects %s as malformed', async (_, makeJson) => {
      const json = makeJson();

      expect(sdkParse(json)).toThrow(/exactly one variant/);
      await expect(
        buildRepo().repo.prepareSignatureRequest({
          transactionJson: json,
          signingPublicKeyHex: SIGNING_KEY,
        }),
      ).rejects.toBeInstanceOf(InvalidTransactionJsonError);
    });
  });

  it.each([
    ['legacy-cspr-transfer-deploy', '100000000'],
    ['legacy-auction-delegate-deploy', '2500000000'],
    ['legacy-cep18-transfer-deploy', '3000000000'],
  ])('accepts the single-variant Deploy %s and reads its payment', async (fixture, amount) => {
    const { repo, accountInfoRepository } = buildRepo();
    jest.spyOn(accountInfoRepository, 'getAccountsInfo').mockResolvedValue({});
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    const transactionJson = JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, `../../../__fixtures__/transactions/${fixture}.json`),
        'utf8',
      ),
    );

    const request = await repo.prepareSignatureRequest({
      transactionJson,
      signingPublicKeyHex: WASM_PROXY_SIGNING_KEY,
    });

    expect(request.payment).toMatchObject({ kind: 'amount', amount });
    expect(request.paymentAmount).toBe(amount);
  });

  it('returns a known error type', () => {
    expect(new InvalidTransactionJsonError('test')).toBeInstanceOf(Error);
  });
  describe('WASM proxy recognition', () => {
    const prepare = async (proxy: () => Promise<unknown>) => {
      const { repo, http } = buildRepo();
      http.get.mockImplementation(({ url }: { url: string }) =>
        url.includes('/odra-wasm-proxies/') ? proxy() : Promise.resolve(undefined),
      );
      jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));

      const request = await repo.prepareSignatureRequest({
        transactionJson: WASM_PROXY_TX,
        signingPublicKeyHex: WASM_PROXY_SIGNING_KEY,
      });

      const packageRequests = http.get.mock.calls.filter(([p]: [{ url: string }]) =>
        p.url.includes('/contract-packages/'),
      );

      return { type: request.action.type, packageRequests };
    };

    it('is a proxy when the body names the requested hash', async () => {
      const body = { data: { blake2b_hash: H, git_commit: 'c', version: '1' } };
      expect((await prepare(() => Promise.resolve(body))).type).toBe('WASM_PROXY');
    });

    it('is a proxy when the body hash differs only in case and 0x', async () => {
      const body = {
        data: { blake2b_hash: `0x${H.toUpperCase()}`, git_commit: 'c', version: '1' },
      };
      expect((await prepare(() => Promise.resolve(body))).type).toBe('WASM_PROXY');
    });

    it('is plain WASM and fetches no package when the body names another hash', async () => {
      const body = { data: { blake2b_hash: 'ff'.repeat(32), git_commit: 'c', version: '1' } };
      const result = await prepare(() => Promise.resolve(body));

      expect(result.type).toBe('WASM');
      expect(result.packageRequests).toHaveLength(0);
    });

    it('is plain WASM on an empty response', async () => {
      expect((await prepare(() => Promise.resolve(undefined))).type).toBe('WASM');
    });

    it('is plain WASM when the body has no hash', async () => {
      expect((await prepare(() => Promise.resolve({ data: {} }))).type).toBe('WASM');
    });

    it('is plain WASM when the request fails', async () => {
      expect((await prepare(() => Promise.reject(new Error('404')))).type).toBe('WASM');
    });
  });
});
