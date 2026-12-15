import * as fs from 'fs';
import * as path from 'path';

import { setupSigningRepositories } from './setupSigning';
import type { IDataRepositories } from './setupData';
import { createMockHttpProvider } from './__test-utils__';
import {
  AccountInfoRepository,
  ContractPackageRepository,
  TokensRepository,
} from './data/repositories';
import { CasperWalletApiByEnvUrl, CasperWalletApiByNetworkUrl, GrpcUrl, ILogger } from './domain';
import * as entryPointTypeModule from './utils/casperSdk/entry-point-type';
import * as rpcClientModule from './utils/casperSdk/rpcClient';

const FIXTURES = path.resolve(__dirname, '__fixtures__/transactions');
const readFixture = (name: string) =>
  JSON.parse(fs.readFileSync(`${FIXTURES}/${name}.json`, 'utf8'));

const buildParams = (httpDataProvider = createMockHttpProvider()) => ({
  httpDataProvider: httpDataProvider as unknown as IDataRepositories['httpDataProvider'],
  accountInfoRepository: new AccountInfoRepository(httpDataProvider, CasperWalletApiByNetworkUrl),
  tokensRepository: new TokensRepository(httpDataProvider, CasperWalletApiByNetworkUrl),
  contractPackageRepository: new ContractPackageRepository(
    httpDataProvider,
    CasperWalletApiByNetworkUrl,
  ),
  casperWalletApiByEnvUrl: CasperWalletApiByEnvUrl,
});

describe('setupSigningRepositories', () => {
  afterEach(() => jest.restoreAllMocks());

  it('gives its logger to the signing request repository', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    const error = new Error('resolver failed');
    jest.spyOn(entryPointTypeModule, 'resolveTxTargetEntryPoint').mockRejectedValue(error);
    const log = { reportError: jest.fn() } as unknown as ILogger;

    const { txSignatureRequestRepository } = setupSigningRepositories({ ...buildParams(), log });

    await txSignatureRequestRepository.prepareSignatureRequest({
      transactionJson: readFixture('unknown-contract'),
      signingPublicKeyHex: readFixture('index').signingKey,
    });

    expect(log.reportError).toHaveBeenCalledWith(error, expect.any(String));
  });

  it('gives its rpcOptions to the signing request repository', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    jest.spyOn(entryPointTypeModule, 'resolveTxTargetEntryPoint').mockResolvedValue(null as never);
    const createClient = jest.spyOn(rpcClientModule, 'createCasperRpcClient');

    const { txSignatureRequestRepository } = setupSigningRepositories({
      ...buildParams(),
      rpcOptions: { handlerType: 'axios', referrerMode: 'referer-header' },
      log: { reportError: jest.fn() } as unknown as ILogger,
    });

    await txSignatureRequestRepository.prepareSignatureRequest({
      transactionJson: readFixture('unknown-contract'),
      signingPublicKeyHex: readFixture('index').signingKey,
      withProxyHeader: true,
    });

    expect(createClient).toHaveBeenCalledWith(
      GrpcUrl.testnet,
      expect.objectContaining({ handlerType: 'axios', referrerMode: 'referer-header' }),
    );
  });
});
