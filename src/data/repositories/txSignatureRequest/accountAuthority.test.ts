import * as fs from 'fs';
import * as path from 'path';
import { EntryPointType } from 'casper-js-sdk';

import { TxSignatureRequestRepository } from './index';
import { AccountInfoRepository } from '../accountInfo';
import { TokensRepository } from '../tokens';
import { ContractPackageRepository } from '../contractPackage';
import { createMockHttpProvider } from '../../../__test-utils__';
import {
  CasperWalletApiByEnvUrl,
  CasperWalletApiByNetworkUrl,
  CSPR_API_PROXY_HEADERS,
  GrpcUrl,
  ICasperRpcOptions,
  ILogger,
} from '../../../domain';
import * as dtoModule from '../../dto/txSignatureRequest/TxSignatureRequestDto';
import * as entryPointTypeModule from '../../../utils/casperSdk/entry-point-type';

jest.mock('casper-js-sdk', () => ({
  ...jest.requireActual('casper-js-sdk'),
  HttpHandler: class {
    ctorArgs: unknown[];
    headers?: unknown;
    referrer?: unknown;
    constructor(...args: unknown[]) {
      this.ctorArgs = args;
    }
    setReferrer = (referrer: unknown) => {
      this.referrer = referrer;
    };
    setCustomHeaders = (headers: unknown) => {
      this.headers = headers;
    };
  },
  RpcClient: class {
    handler: unknown;
    constructor(handler: unknown) {
      this.handler = handler;
    }
    getAccountInfo = jest.fn().mockRejectedValue(new Error('offline'));
    getStateItem = jest.fn().mockRejectedValue(new Error('offline'));
  },
}));

const FIXTURES = path.resolve(__dirname, '../../../__fixtures__/transactions');
const fixture = (name: 'unknown-contract' | 'cspr-native-transfer') =>
  JSON.parse(fs.readFileSync(`${FIXTURES}/${name}.json`, 'utf8'));
const SIGNING_KEY = JSON.parse(fs.readFileSync(`${FIXTURES}/index.json`, 'utf8')).signingKey;

const buildRepo = (
  httpAuthorizationHeader?: string,
  log?: ILogger,
  rpcOptions?: Omit<ICasperRpcOptions, 'authorizationHeader'>,
) => {
  const http = createMockHttpProvider();
  return new TxSignatureRequestRepository(
    http,
    new AccountInfoRepository(http, CasperWalletApiByNetworkUrl),
    new TokensRepository(http, CasperWalletApiByNetworkUrl),
    new ContractPackageRepository(http, CasperWalletApiByNetworkUrl),
    CasperWalletApiByEnvUrl,
    GrpcUrl,
    httpAuthorizationHeader,
    log,
    rpcOptions,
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
    jest.clearAllMocks();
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
      .mockResolvedValue(
        resolved && { entryPointType: resolved, packageVersion: null, upgradable: false },
      );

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
      .mockResolvedValue({
        entryPointType: EntryPointType.Called,
        packageVersion: null,
        upgradable: false,
      });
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
        upgradable: false,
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
    jest.spyOn(entryPointTypeModule, 'resolveTxTargetEntryPoint').mockResolvedValue({
      entryPointType: EntryPointType.Called,
      packageVersion: null,
      upgradable: false,
    });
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

  const prepare = (repo = buildRepo()) =>
    repo.prepareSignatureRequest({
      transactionJson: fixture('unknown-contract'),
      signingPublicKeyHex: SIGNING_KEY,
    });

  const resolveWith = (upgradable: boolean, isLatest: boolean, type = EntryPointType.Called) =>
    jest.spyOn(entryPointTypeModule, 'resolveTxTargetEntryPoint').mockResolvedValue({
      entryPointType: type,
      packageVersion: { contractVersion: 1, protocolVersionMajor: 2, isLatest },
      upgradable,
    });

  it.each([
    [true, true, false],
    [true, false, false],
    [false, true, true],
    [false, false, false],
  ])(
    'with upgradable %s and isLatest %s passes targetIsLatestPackageVersion %s',
    async (upgradable, isLatest, expected) => {
      resolveWith(upgradable, isLatest);
      const dto = spyOnDto();

      await prepare();

      expect(dto.mock.calls[dto.mock.calls.length - 1][0].targetIsLatestPackageVersion).toBe(
        expected,
      );
    },
  );

  it('passes targetIsUpgradable to the DTO and reports an upgradable Called target', async () => {
    resolveWith(true, true);
    const dto = spyOnDto();

    const request = await prepare();

    expect(dto.mock.calls[dto.mock.calls.length - 1][0].targetIsUpgradable).toBe(true);
    expect(request.accountAuthority).toEqual(['upgradableTarget']);
  });

  it('reports nothing for a Called target that is not upgradable', async () => {
    resolveWith(false, true);

    expect((await prepare()).accountAuthority).toEqual([]);
  });

  it('passes targetIsUpgradable false when the lookup rejects', async () => {
    jest.spyOn(entryPointTypeModule, 'resolveTxTargetEntryPoint').mockRejectedValue(new Error('x'));
    const dto = spyOnDto();

    await prepare();

    expect(dto.mock.calls[dto.mock.calls.length - 1][0].targetIsUpgradable).toBe(false);
  });

  it('gives the resolved target to every DTO the request builds', async () => {
    resolveWith(false, true, EntryPointType.Caller);
    const dto = spyOnDto();

    await prepare();

    expect(dto.mock.calls.length).toBeGreaterThan(1);
    for (const [props] of dto.mock.calls) {
      expect(props).toMatchObject({
        targetEntryPointType: EntryPointType.Caller,
        targetIsLatestPackageVersion: true,
        targetIsUpgradable: false,
      });
    }
  });

  it('passes its logger to the resolver', async () => {
    const resolver = resolveWith(false, true);
    const log: ILogger = { reportError: jest.fn() } as unknown as ILogger;

    await prepare(buildRepo(undefined, log));

    expect(resolver.mock.calls[0][3]).toBe(log);
  });

  it('reports a resolver failure to the logger and the request as unverified', async () => {
    const error = new Error('boom');
    jest.spyOn(entryPointTypeModule, 'resolveTxTargetEntryPoint').mockRejectedValue(error);
    const log: ILogger = { reportError: jest.fn() } as unknown as ILogger;

    const request = await prepare(buildRepo(undefined, log));

    expect(request.accountAuthority).toEqual(['unverifiedEntryPoint']);
    expect(log.reportError).toHaveBeenCalledWith(error, expect.any(String));
  });

  describe('resolver client', () => {
    const resolverHandler = async (
      header: string | undefined,
      withProxyHeader: boolean,
      rpcOptions?: Omit<ICasperRpcOptions, 'authorizationHeader'>,
    ) => {
      const resolver = resolveWith(false, true);

      await buildRepo(header, undefined, rpcOptions).prepareSignatureRequest({
        transactionJson: fixture('unknown-contract'),
        signingPublicKeyHex: SIGNING_KEY,
        withProxyHeader,
      });

      return (resolver.mock.calls[0][1] as unknown as { handler: Record<string, unknown> }).handler;
    };

    it('is built with the network URL, the Authorization header and the referrer', async () => {
      const handler = await resolverHandler('token', true);

      expect(handler.ctorArgs).toEqual([GrpcUrl.testnet, 'fetch']);
      expect(handler.headers).toEqual({ Authorization: 'token' });
      expect(handler.referrer).toBe(CSPR_API_PROXY_HEADERS.Referer);
    });

    it('omits the Authorization header and the referrer when not configured', async () => {
      const handler = await resolverHandler(undefined, false);

      expect(handler.headers).toBeUndefined();
      expect(handler.referrer).toBeUndefined();
    });

    it('uses the injected handler type and sends the referrer as a header in referer-header mode', async () => {
      const handler = await resolverHandler('token', true, {
        handlerType: 'axios',
        referrerMode: 'referer-header',
      });

      expect(handler.ctorArgs).toEqual([GrpcUrl.testnet, 'axios']);
      expect(handler.headers).toEqual({
        Authorization: 'token',
        Referer: CSPR_API_PROXY_HEADERS.Referer,
      });
      expect(handler.referrer).toBeUndefined();
    });

    it('omits the Referer header in referer-header mode when the proxy header is off', async () => {
      const handler = await resolverHandler(undefined, false, {
        handlerType: 'axios',
        referrerMode: 'referer-header',
      });

      expect(handler.ctorArgs).toEqual([GrpcUrl.testnet, 'axios']);
      expect(handler.headers).toBeUndefined();
      expect(handler.referrer).toBeUndefined();
    });
  });
});
