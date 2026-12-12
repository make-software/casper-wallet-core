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
  CLValue,
  ContractCallBuilder,
  ContractHash,
  Conversions,
  Deploy,
  DeployHeader,
  ExecutableDeployItem,
  FixedMode,
  PublicKey,
  StoredContractByHash,
  StoredContractByName,
  StoredVersionedContractByHash,
  StoredVersionedContractByName,
  Transaction,
  TransactionV1,
  TransactionV1Payload,
  TransferDeployItem,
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
    await expect(rejection).rejects.toMatchObject({ reason: 'malformed' });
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
    const wasm = () =>
      ExecutableDeployItem.newModuleBytes(
        new Uint8Array([0, 97, 115, 109]),
        Args.fromMap({
          amount: CLValue.newCLUInt512('5'),
          target: CLValue.newCLPublicKey(sender),
        }),
      );

    const deployJson = (
      payment: ExecutableDeployItem,
      session: ExecutableDeployItem,
      chainName = 'casper-test',
    ) => {
      const header = DeployHeader.default();
      header.account = sender;
      header.chainName = chainName;
      return Deploy.toJSON(Deploy.makeDeploy(header, payment, session));
    };

    const prepare = (transactionJson: unknown) =>
      buildRepo().repo.prepareSignatureRequest({
        transactionJson: transactionJson as never,
        signingPublicKeyHex: SIGNING_KEY,
      });

    it('rejects a Deploy whose session sets both wasm and a Transfer', async () => {
      const session = wasm();
      session.transfer = TransferDeployItem.newTransfer('5', sender, undefined, 1);

      await expect(
        prepare(deployJson(ExecutableDeployItem.standardPayment('1000000000000'), session)),
      ).rejects.toBeInstanceOf(InvalidTransactionJsonError);
    });

    it.each([
      [
        'StoredContractByHash',
        (item: ExecutableDeployItem) => {
          item.storedContractByHash = new StoredContractByHash(
            ContractHash.newContract('aa'.repeat(32)),
            'transfer',
            Args.fromMap({}),
          );
        },
      ],
      [
        'StoredContractByName',
        (item: ExecutableDeployItem) => {
          item.storedContractByName = new StoredContractByName(
            'token',
            'transfer',
            Args.fromMap({}),
          );
        },
      ],
      [
        'StoredVersionedContractByHash',
        (item: ExecutableDeployItem) => {
          item.storedVersionedContractByHash = new StoredVersionedContractByHash(
            ContractHash.newContract('aa'.repeat(32)),
            'transfer',
            Args.fromMap({}),
          );
        },
      ],
      [
        'StoredVersionedContractByName',
        (item: ExecutableDeployItem) => {
          item.storedVersionedContractByName = new StoredVersionedContractByName(
            'token',
            'transfer',
            Args.fromMap({}),
          );
        },
      ],
    ])('rejects a Deploy whose session sets both %s and a Transfer', async (_, setStored) => {
      const session = new ExecutableDeployItem();
      setStored(session);
      session.transfer = TransferDeployItem.newTransfer('5', sender, undefined, 1);

      await expect(
        prepare(deployJson(ExecutableDeployItem.standardPayment('1000000000000'), session)),
      ).rejects.toBeInstanceOf(InvalidTransactionJsonError);
    });

    it('rejects a Deploy whose payment sets both module bytes and a stored contract', async () => {
      const payment = ExecutableDeployItem.standardPayment('1000000000');
      payment.storedContractByName = new StoredContractByName('pay', 'call', Args.fromMap({}));

      await expect(prepare(deployJson(payment, wasm()))).rejects.toBeInstanceOf(
        InvalidTransactionJsonError,
      );
    });

    it('rejects a TransactionV1 whose pricing mode sets both PaymentLimited and Fixed', async () => {
      const base = new ContractCallBuilder()
        .byPackageHash('cc'.repeat(32))
        .entryPoint('approve')
        .from(sender)
        .chainName('casper-test')
        .payment(500_000_000_000_000, 1)
        .runtimeArgs(Args.fromMap({}))
        .build();
      const fixed = new FixedMode();
      fixed.gasPriceTolerance = 1;
      fixed.additionalComputationFactor = 0;
      const pricingMode = base.pricingMode;
      pricingMode.fixed = fixed;
      const payload = TransactionV1Payload.build({
        initiatorAddr: base.initiatorAddr,
        args: base.args,
        ttl: base.ttl,
        entryPoint: base.entryPoint,
        pricingMode,
        timestamp: base.timestamp,
        transactionTarget: base.target,
        scheduling: base.scheduling,
        chainName: 'casper-test',
      });

      await expect(
        prepare(TransactionV1.toJSON(TransactionV1.makeTransactionV1(payload))),
      ).rejects.toBeInstanceOf(InvalidTransactionJsonError);
    });

    it.each([
      ['ByName', (b: ContractCallBuilder) => b.byName('token')],
      ['ByPackageHash', (b: ContractCallBuilder) => b.byPackageHash('bb'.repeat(32))],
      ['ByPackageName', (b: ContractCallBuilder) => b.byPackageName('token')],
    ])(
      'rejects a TransactionV1 whose stored target sets both ByHash and %s',
      async (_, setOther) => {
        const contractCall = () =>
          new ContractCallBuilder()
            .entryPoint('transfer')
            .from(sender)
            .chainName('casper-test')
            .payment(2_500_000_000, 1)
            .runtimeArgs(Args.fromMap({}));
        const base = contractCall().byHash('aa'.repeat(32)).build();
        const other = setOther(contractCall()).build();
        const target = base.target;
        Object.assign(target.stored!.id, other.target.stored!.id, {
          byHash: base.target.stored!.id.byHash,
        });
        const payload = TransactionV1Payload.build({
          initiatorAddr: base.initiatorAddr,
          args: base.args,
          ttl: base.ttl,
          entryPoint: base.entryPoint,
          pricingMode: base.pricingMode,
          timestamp: base.timestamp,
          transactionTarget: target,
          scheduling: base.scheduling,
          chainName: 'casper-test',
        });

        await expect(
          prepare(TransactionV1.toJSON(TransactionV1.makeTransactionV1(payload))),
        ).rejects.toBeInstanceOf(InvalidTransactionJsonError);
      },
    );

    it('rejects an ambiguous Deploy on a chain the library does not know', async () => {
      const session = wasm();
      session.transfer = TransferDeployItem.newTransfer('5', sender, undefined, 1);

      await expect(
        prepare(
          deployJson(
            ExecutableDeployItem.standardPayment('1000000000000'),
            session,
            'casper-net-1',
          ),
        ),
      ).rejects.toMatchObject({ reason: 'ambiguousVariant' });
    });

    it('names the ambiguity as the source of the rejection', async () => {
      const session = wasm();
      session.transfer = TransferDeployItem.newTransfer('5', sender, undefined, 1);

      const error: InvalidTransactionJsonError = await prepare(
        deployJson(ExecutableDeployItem.standardPayment('1000000000000'), session),
      ).then(
        () => {
          throw new Error('expected a rejection');
        },
        (e: InvalidTransactionJsonError) => e,
      );

      expect(error.message).toBe('errors:invalid-transaction-json-error');
      expect(error.reason).toBe('ambiguousVariant');
      expect(JSON.parse(JSON.stringify(error))).toMatchObject({ reason: 'ambiguousVariant' });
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
