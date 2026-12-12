import * as fs from 'fs';
import * as path from 'path';
import { EntryPointType } from 'casper-js-sdk';

import { TxSignatureRequestRepository } from './index';
import { AccountInfoRepository } from '../accountInfo';
import { TokensRepository } from '../tokens';
import { ContractPackageRepository } from '../contractPackage';
import { createMockHttpProvider } from '../../../__test-utils__';
import { CasperWalletApiByEnvUrl, CasperWalletApiByNetworkUrl, GrpcUrl } from '../../../domain';
import * as entryPointTypeModule from '../../../utils/casperSdk/entry-point-type';

const FIXTURES = path.resolve(__dirname, '../../../__fixtures__/transactions');
const fixture = (name: 'unknown-contract' | 'cspr-native-transfer') =>
  JSON.parse(fs.readFileSync(`${FIXTURES}/${name}.json`, 'utf8'));
const SIGNING_KEY = JSON.parse(fs.readFileSync(`${FIXTURES}/index.json`, 'utf8')).signingKey;

const buildRepo = () => {
  const http = createMockHttpProvider();
  return new TxSignatureRequestRepository(
    http,
    new AccountInfoRepository(http, CasperWalletApiByNetworkUrl),
    new TokensRepository(http, CasperWalletApiByNetworkUrl),
    new ContractPackageRepository(http, CasperWalletApiByNetworkUrl),
    CasperWalletApiByEnvUrl,
    GrpcUrl,
  );
};

describe('TxSignatureRequestRepository — account authority', () => {
  beforeEach(() => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    [EntryPointType.Caller, ['callerEntryPoint']],
    [EntryPointType.Called, []],
    [null, ['unverifiedEntryPoint']],
  ])('passes a resolved %s entry point to the request', async (resolved, expected) => {
    const resolver = jest
      .spyOn(entryPointTypeModule, 'getTxTargetEntryPointType')
      .mockResolvedValue(resolved);

    const request = await buildRepo().prepareSignatureRequest({
      transactionJson: fixture('unknown-contract'),
      signingPublicKeyHex: SIGNING_KEY,
    });

    expect(request.accountAuthority).toEqual(expected);
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(resolver.mock.calls[0][0].entryPoint.customEntryPoint).toBe('do_something');
  });

  it('still returns the request when the lookup rejects', async () => {
    jest
      .spyOn(entryPointTypeModule, 'getTxTargetEntryPointType')
      .mockRejectedValue(new Error('boom'));

    const request = await buildRepo().prepareSignatureRequest({
      transactionJson: fixture('unknown-contract'),
      signingPublicKeyHex: SIGNING_KEY,
    });

    expect(request.accountAuthority).toEqual(['unverifiedEntryPoint']);
  });

  it('does not look up a transaction without a stored target', async () => {
    const resolver = jest.spyOn(entryPointTypeModule, 'getTxTargetEntryPointType');

    const request = await buildRepo().prepareSignatureRequest({
      transactionJson: fixture('cspr-native-transfer'),
      signingPublicKeyHex: SIGNING_KEY,
    });

    expect(resolver).not.toHaveBeenCalled();
    expect(request.accountAuthority).toEqual([]);
  });
});
