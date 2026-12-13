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
import { CasperWalletApiByEnvUrl, CasperWalletApiByNetworkUrl, ILogger } from './domain';
import * as entryPointTypeModule from './utils/casperSdk/entry-point-type';

const FIXTURES = path.resolve(__dirname, '__fixtures__/transactions');

describe('setupSigningRepositories', () => {
  afterEach(() => jest.restoreAllMocks());

  it('gives its logger to the signing request repository', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    const error = new Error('resolver failed');
    jest.spyOn(entryPointTypeModule, 'resolveTxTargetEntryPoint').mockRejectedValue(error);
    const log = { reportError: jest.fn() } as unknown as ILogger;
    const httpDataProvider = createMockHttpProvider();

    const { txSignatureRequestRepository } = setupSigningRepositories({
      httpDataProvider: httpDataProvider as unknown as IDataRepositories['httpDataProvider'],
      accountInfoRepository: new AccountInfoRepository(
        httpDataProvider,
        CasperWalletApiByNetworkUrl,
      ),
      tokensRepository: new TokensRepository(httpDataProvider, CasperWalletApiByNetworkUrl),
      contractPackageRepository: new ContractPackageRepository(
        httpDataProvider,
        CasperWalletApiByNetworkUrl,
      ),
      casperWalletApiByEnvUrl: CasperWalletApiByEnvUrl,
      log,
    });

    await txSignatureRequestRepository.prepareSignatureRequest({
      transactionJson: JSON.parse(fs.readFileSync(`${FIXTURES}/unknown-contract.json`, 'utf8')),
      signingPublicKeyHex: JSON.parse(fs.readFileSync(`${FIXTURES}/index.json`, 'utf8')).signingKey,
    });

    expect(log.reportError).toHaveBeenCalledWith(error, expect.any(String));
  });
});
