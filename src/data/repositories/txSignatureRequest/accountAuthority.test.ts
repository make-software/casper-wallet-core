import * as fs from 'fs';
import * as path from 'path';
import { EntryPointType } from 'casper-js-sdk';

import { TxSignatureRequestRepository } from './index';
import { AccountInfoRepository } from '../accountInfo';
import { TokensRepository } from '../tokens';
import { ContractPackageRepository } from '../contractPackage';
import { createMockHttpProvider } from '../../../__test-utils__';
import { CasperWalletApiByEnvUrl, CasperWalletApiByNetworkUrl, GrpcUrl } from '../../../domain';
import * as dtoModule from '../../dto/txSignatureRequest/TxSignatureRequestDto';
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

const spyOnDto = () => {
  const Actual = dtoModule.TxSignatureRequestDto;

  return jest
    .spyOn(dtoModule, 'TxSignatureRequestDto')
    .mockImplementation(((props: dtoModule.TxSignatureRequestDtoProps) =>
      Reflect.construct(Actual, [props])) as never);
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
      .spyOn(entryPointTypeModule, 'resolveTxTargetEntryPoint')
      .mockResolvedValue(resolved && { entryPointType: resolved, packageVersion: null });

    const request = await buildRepo().prepareSignatureRequest({
      transactionJson: fixture('unknown-contract'),
      signingPublicKeyHex: SIGNING_KEY,
    });

    expect(request.accountAuthority).toEqual(expected);
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(resolver.mock.calls[0][0].entryPoint.customEntryPoint).toBe('do_something');
  });

  it('reuses one entry point cache across requests on a network', async () => {
    const resolver = jest
      .spyOn(entryPointTypeModule, 'resolveTxTargetEntryPoint')
      .mockResolvedValue({ entryPointType: EntryPointType.Called, packageVersion: null });
    const repo = buildRepo();

    for (let i = 0; i < 2; i++) {
      await repo.prepareSignatureRequest({
        transactionJson: fixture('unknown-contract'),
        signingPublicKeyHex: SIGNING_KEY,
      });
    }

    expect(resolver.mock.calls[0][2]).toBeDefined();
    expect(resolver.mock.calls[1][2]).toBe(resolver.mock.calls[0][2]);
  });

  it('still returns the request when the lookup rejects', async () => {
    jest
      .spyOn(entryPointTypeModule, 'resolveTxTargetEntryPoint')
      .mockRejectedValue(new Error('boom'));

    const request = await buildRepo().prepareSignatureRequest({
      transactionJson: fixture('unknown-contract'),
      signingPublicKeyHex: SIGNING_KEY,
    });

    expect(request.accountAuthority).toEqual(['unverifiedEntryPoint']);
  });

  it.each([
    [true, true],
    [false, false],
  ])('passes packageVersion.isLatest %s to the DTO as %s', async (isLatest, expected) => {
    const resolver = jest
      .spyOn(entryPointTypeModule, 'resolveTxTargetEntryPoint')
      .mockResolvedValue({
        entryPointType: EntryPointType.Called,
        packageVersion: { contractVersion: 1, protocolVersionMajor: 2, isLatest },
      });
    const dto = spyOnDto();

    await buildRepo().prepareSignatureRequest({
      transactionJson: fixture('unknown-contract'),
      signingPublicKeyHex: SIGNING_KEY,
    });

    expect(dto.mock.calls[dto.mock.calls.length - 1][0].targetIsLatestPackageVersion).toBe(
      expected,
    );
    expect(resolver).toHaveBeenCalledTimes(1);
  });

  it('passes false to the DTO when the resolver gives no package version', async () => {
    jest
      .spyOn(entryPointTypeModule, 'resolveTxTargetEntryPoint')
      .mockResolvedValue({ entryPointType: EntryPointType.Called, packageVersion: null });
    const dto = spyOnDto();

    await buildRepo().prepareSignatureRequest({
      transactionJson: fixture('unknown-contract'),
      signingPublicKeyHex: SIGNING_KEY,
    });

    expect(dto.mock.calls[dto.mock.calls.length - 1][0].targetIsLatestPackageVersion).toBe(false);
  });

  it('passes false to the DTO when the lookup rejects', async () => {
    jest.spyOn(entryPointTypeModule, 'resolveTxTargetEntryPoint').mockRejectedValue(new Error('x'));
    const dto = spyOnDto();

    await buildRepo().prepareSignatureRequest({
      transactionJson: fixture('unknown-contract'),
      signingPublicKeyHex: SIGNING_KEY,
    });

    expect(dto.mock.calls[dto.mock.calls.length - 1][0].targetIsLatestPackageVersion).toBe(false);
  });

  it('does not look up a transaction without a stored target', async () => {
    const resolver = jest.spyOn(entryPointTypeModule, 'resolveTxTargetEntryPoint');

    const request = await buildRepo().prepareSignatureRequest({
      transactionJson: fixture('cspr-native-transfer'),
      signingPublicKeyHex: SIGNING_KEY,
    });

    expect(resolver).not.toHaveBeenCalled();
    expect(request.accountAuthority).toEqual([]);
  });
});
