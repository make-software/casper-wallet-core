import * as fs from 'fs';
import * as path from 'path';
import {
  Args,
  CasperNetworkName,
  CLTypeKey,
  CLTypeUInt8,
  CLValue,
  ContractCallBuilder,
  Key,
  PublicKey,
} from 'casper-js-sdk';

import { TxSignatureRequestRepository } from './index';
import { AccountInfoRepository } from '../accountInfo';
import { TokensRepository } from '../tokens';
import { ContractPackageRepository } from '../contractPackage';
import { createMockHttpProvider } from '../../../__test-utils__';
import {
  CasperWalletApiByEnvUrl,
  CasperWalletApiByNetworkUrl,
  GrpcUrl,
  IAccountInfo,
} from '../../../domain';
import { isTxSignatureRequestAssociatedKeysAction } from '../../../utils';

const KEY_A = 'aa'.repeat(32);
const KEY_B = 'bb'.repeat(32);

jest.mock('casper-js-sdk', () => ({
  ...jest.requireActual('casper-js-sdk'),
  RpcClient: class {
    getAccountInfo = jest.fn().mockResolvedValue({
      account: {
        associatedKeys: [{ accountHash: { toHex: () => 'bb'.repeat(32) }, weight: 1 }],
        actionThresholds: { deployment: 1, keyManagement: 1 },
      },
    });
    getStateItem = jest.fn().mockRejectedValue(new Error('offline'));
  },
}));

const FIXTURES = path.resolve(__dirname, '../../../__fixtures__/transactions');
const SIGNING_KEY = JSON.parse(fs.readFileSync(`${FIXTURES}/index.json`, 'utf8')).signingKey;
const PACKAGE_HASH = 'ff9c3c0c447d2e3a79c02e13d048c03f6fac8a911fdc04118cc754c84ef6259e';

const info = (accountHash: string, name: string): IAccountInfo => ({
  id: accountHash,
  accountHash,
  publicKey: '',
  name,
  brandingLogo: null,
  csprName: null,
  csprNameExpiresAt: null,
  explorerLink: null,
});

const setKeysTxJson = () =>
  JSON.parse(
    JSON.stringify(
      new ContractCallBuilder()
        .from(PublicKey.fromHex(SIGNING_KEY))
        .byPackageHash(PACKAGE_HASH)
        .entryPoint('set_associated_keys')
        .runtimeArgs(
          Args.fromMap({
            deployment_threshold: CLValue.newCLUint8(1),
            key_management_threshold: CLValue.newCLUint8(1),
            keys: CLValue.newCLList(CLTypeKey, [
              CLValue.newCLKey(Key.newKey(`account-hash-${KEY_A}`)),
            ]),
            weights: CLValue.newCLList(CLTypeUInt8, [CLValue.newCLUint8(1)]),
          }),
        )
        .payment(3_000_000_000)
        .chainName(CasperNetworkName.Testnet)
        .build(),
    ),
  );

describe('TxSignatureRequestRepository — associated keys', () => {
  beforeEach(() => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const setUp = () => {
    const http = createMockHttpProvider();
    const accountInfoRepository = new AccountInfoRepository(http, CasperWalletApiByNetworkUrl);
    const lookup = jest.spyOn(accountInfoRepository, 'getAccountsInfo').mockResolvedValue({});
    const repo = new TxSignatureRequestRepository(
      http,
      accountInfoRepository,
      new TokensRepository(http, CasperWalletApiByNetworkUrl),
      new ContractPackageRepository(http, CasperWalletApiByNetworkUrl),
      CasperWalletApiByEnvUrl,
      GrpcUrl,
    );

    return { repo, lookup, accountInfoRepository };
  };

  it('looks up account info for keys the call omits', async () => {
    const { repo, lookup } = setUp();

    await repo.prepareSignatureRequest({
      transactionJson: setKeysTxJson(),
      signingPublicKeyHex: SIGNING_KEY,
    });

    expect(lookup.mock.calls[0][0].accountHashes).toEqual(expect.arrayContaining([KEY_A, KEY_B]));
  });

  it('returns the call compared with the sender account and labelled from the cache', async () => {
    const { repo, accountInfoRepository } = setUp();
    jest
      .spyOn(accountInfoRepository, 'getAccountsInfoMapCache')
      .mockReturnValue({ [KEY_A]: info(KEY_A, 'Alice'), [KEY_B]: info(KEY_B, 'Bob') });

    const { action } = await repo.prepareSignatureRequest({
      transactionJson: setKeysTxJson(),
      signingPublicKeyHex: SIGNING_KEY,
    });

    if (!isTxSignatureRequestAssociatedKeysAction(action)) {
      throw new Error(`expected ASSOCIATED_KEYS, got ${action.type}`);
    }
    expect(action.keysUpdate?.isCurrentStateKnown).toBe(true);
    expect(
      action.keysUpdate?.keys.map(key => [
        key.accountHash,
        key.kind,
        key.weight,
        key.currentWeight,
        key.accountInfo?.name,
      ]),
    ).toEqual([
      [KEY_A, 'added', 1, null, 'Alice'],
      [KEY_B, 'omitted', null, 1, 'Bob'],
    ]);
  });
});
