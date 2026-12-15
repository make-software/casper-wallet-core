import {
  AuctionManagerEntryPoint,
  CasperNetworkName,
  Deploy,
  KeyAlgorithm,
  makeAuctionManagerDeploy,
  makeCep18TransferDeploy,
  makeCep18TransferTransaction,
  makeCsprTransferDeploy,
  PrivateKey,
  Transaction,
} from 'casper-js-sdk';
import { CasperNetwork } from '../../domain/common';
import { CasperSdkNetworkName } from '../../domain/constants';
import * as casperSdkBarrel from './index';
import {
  AuctionManagerEntryPointMap,
  buildAuctionManagerTransactions,
  buildCep18TransferTransactions,
  buildCsprTransferTransactions,
  buildNftTransferTransactions,
} from './tx-builders';
import {
  makeNftTransferDeploy,
  makeNftTransferTransaction,
  NFTTokenStandard,
} from './cep-nft-transfer';

const TS = '2026-01-01T00:00:00.000Z';
const sender = PrivateKey.generate(KeyAlgorithm.SECP256K1).publicKey.toHex();
const recipient = PrivateKey.generate(KeyAlgorithm.ED25519).publicKey.toHex();
const PKG = 'b2ec4f982efa8643c979cb3ab42ad1a18851c2e6f91804cd3e65c079679bdc59';

describe('buildCsprTransferTransactions', () => {
  const params = {
    network: 'testnet' as const,
    senderPublicKeyHex: sender,
    recipientPublicKeyHex: recipient,
    transferAmountMotes: '2500000000',
    timestamp: TS,
  };

  it('2.x: native TransactionV1 + legacy fallback deploy', () => {
    const { transaction, fallbackDeploy } = buildCsprTransferTransactions(params, '2.0.0');
    expect(transaction.getDeploy()).toBeFalsy();
    expect(fallbackDeploy).toBeTruthy();
    expect(transaction.chainName).toBe('casper-test');
  });

  it('1.x: deploy-wrapped transaction, byte-equal to a direct SDK deploy build', () => {
    const { transaction } = buildCsprTransferTransactions(params, '1.5.8');
    const deploy = transaction.getDeploy();
    expect(deploy).toBeTruthy();

    const direct = makeCsprTransferDeploy({
      chainName: 'casper-test',
      senderPublicKeyHex: sender,
      recipientPublicKeyHex: recipient,
      transferAmount: '2500000000',
      timestamp: TS,
    });
    expect(JSON.stringify(Deploy.toJSON(deploy as Deploy))).toBe(
      JSON.stringify(Deploy.toJSON(direct)),
    );
  });

  it('memo passes through untouched and is not defaulted', () => {
    // The SDK carries `memo` as the transfer's numeric `id` CLValue (`Some`/`None` of U64), so
    // the assertion reads that arg rather than matching text.
    const withMemo = buildCsprTransferTransactions({ ...params, memo: '777' }, '1.5.8');
    const noMemo = buildCsprTransferTransactions(params, '1.5.8');
    const idArg = (name: [string, { bytes: string }][]) =>
      name.find(([argName]) => argName === 'id')?.[1].bytes;

    const withMemoArgs = (Deploy.toJSON(withMemo.fallbackDeploy) as any).session.Transfer.args;
    const noMemoArgs = (Deploy.toJSON(noMemo.fallbackDeploy) as any).session.Transfer.args;
    expect(idArg(withMemoArgs)).toBe('010903000000000000');
    expect(idArg(noMemoArgs)).toBe('00');

    // deterministic: two no-memo builds are identical (no Date.now injection)
    expect(JSON.stringify(Deploy.toJSON(noMemo.fallbackDeploy))).toBe(
      JSON.stringify(Deploy.toJSON(buildCsprTransferTransactions(params, '1.5.8').fallbackDeploy)),
    );
  });

  it('gasPrice defaults to 1 on both tx and fallback when omitted', () => {
    const { transaction, fallbackDeploy } = buildCsprTransferTransactions(params, '2.0.0');
    const txJson = transaction.toJSON() as unknown as Record<string, any>;
    expect(txJson.payload.pricing_mode.PaymentLimited.gas_price_tolerance).toBe(1);
    expect((Deploy.toJSON(fallbackDeploy) as any).header.gas_price).toBe(1);
  });

  it.each([
    ['mainnet', 'casper'],
    ['testnet', 'casper-test'],
    ['devnet', 'dev-net'],
    ['integration', 'integration-test'],
  ] satisfies [CasperNetwork, string][])(
    'maps network %s to chain name %s via CasperSdkNetworkName',
    (network, chainName) => {
      const { transaction } = buildCsprTransferTransactions({ ...params, network }, '2.0.0');
      expect(transaction.chainName).toBe(chainName);
    },
  );

  const deployIdBytes = (deploy: Deploy) =>
    (Deploy.toJSON(deploy) as any).session.Transfer.args.find(
      ([name]: [string]) => name === 'id',
    )?.[1].bytes;
  const v1IdBytes = (tx: { toJSON(): unknown }) =>
    (tx.toJSON() as any).payload.fields.args.Named.find(([name]: [string]) => name === 'id')?.[1]
      .bytes;

  it('memo "0" is id Some(0) on both forms (2.x)', () => {
    const { transaction, fallbackDeploy } = buildCsprTransferTransactions(
      { ...params, memo: '0' },
      '2.0.0',
    );
    expect(v1IdBytes(transaction)).toBe('010000000000000000');
    expect(deployIdBytes(fallbackDeploy)).toBe('010000000000000000');
  });

  it('memo "0" is id Some(0) on both forms (1.x)', () => {
    const { transaction, fallbackDeploy } = buildCsprTransferTransactions(
      { ...params, memo: '0' },
      '1.5.8',
    );
    expect(deployIdBytes(transaction.getDeploy()!)).toBe('010000000000000000');
    expect(deployIdBytes(fallbackDeploy)).toBe('010000000000000000');
  });

  it('an empty memo is no id', () => {
    const { transaction, fallbackDeploy } = buildCsprTransferTransactions(
      { ...params, memo: '' },
      '2.0.0',
    );
    expect(v1IdBytes(transaction)).toBeUndefined();
    expect(deployIdBytes(fallbackDeploy)).toBe('00');
  });

  it('a memo with leading zeros is the same id on both forms', () => {
    const { transaction, fallbackDeploy } = buildCsprTransferTransactions(
      { ...params, memo: '007' },
      '2.0.0',
    );
    expect(v1IdBytes(transaction)).toBe('010700000000000000');
    expect(deployIdBytes(fallbackDeploy)).toBe('010700000000000000');
  });

  it('the u64 maximum memo is the exact id on both forms', () => {
    const { transaction, fallbackDeploy } = buildCsprTransferTransactions(
      { ...params, memo: '18446744073709551615' },
      '2.0.0',
    );
    expect(v1IdBytes(transaction)).toBe('01ffffffffffffffff');
    expect(deployIdBytes(fallbackDeploy)).toBe('01ffffffffffffffff');
  });

  it('refuses a memo that is not a u64', () => {
    expect(() => buildCsprTransferTransactions({ ...params, memo: 'abc' }, '2.0.0')).toThrow(
      'Invalid transfer memo "abc": expected an unsigned 64-bit integer',
    );
  });

  it('refuses an unknown network before reading the memo', () => {
    expect(() =>
      buildCsprTransferTransactions(
        { ...params, network: 'foo' as CasperNetwork, memo: 'abc' },
        '2.0.0',
      ),
    ).toThrow('Unknown Casper network "foo"');
  });
});

describe('buildCep18TransferTransactions', () => {
  const params = {
    network: 'mainnet' as const,
    contractPackageHash: PKG,
    senderPublicKeyHex: sender,
    recipientPublicKeyHex: recipient,
    transferAmountMotes: '25000000000',
    paymentAmountMotes: '3000000000',
    timestamp: TS,
  };

  it('2.x: V1 tx targets the package hash; fallback deploy targets the same package with a transfer entry point', () => {
    const { transaction, fallbackDeploy } = buildCep18TransferTransactions(params, '2.0.0');
    expect(transaction.getDeploy()).toBeFalsy();

    const txJson = transaction.toJSON() as unknown as Record<string, any>;
    expect(txJson.payload.fields.target.Stored.id.ByPackageHash.addr).toBe(PKG);
    expect(txJson.payload.fields.entry_point).toEqual({ Custom: 'transfer' });

    const fallbackJson = Deploy.toJSON(fallbackDeploy) as any;
    expect(fallbackJson.session.StoredVersionedContractByHash.hash).toBe(PKG);
    expect(fallbackJson.session.StoredVersionedContractByHash.entry_point).toBe('transfer');
  });

  it('1.x: deploy-wrapped transaction, byte-equal to a direct SDK deploy build', () => {
    const { transaction, fallbackDeploy } = buildCep18TransferTransactions(params, '1.5.8');
    const deploy = transaction.getDeploy();
    expect(deploy).toBeTruthy();
    expect(fallbackDeploy).toBeInstanceOf(Deploy);

    const direct = makeCep18TransferDeploy({
      chainName: 'casper',
      contractPackageHash: PKG,
      paymentAmount: '3000000000',
      recipientPublicKeyHex: recipient,
      senderPublicKeyHex: sender,
      transferAmount: '25000000000',
      timestamp: TS,
    });
    expect(JSON.stringify(Deploy.toJSON(deploy as Deploy))).toBe(
      JSON.stringify(Deploy.toJSON(direct)),
    );
  });

  it('paymentAmountMotes lands in payment on both the 2.x tx and the fallback deploy', () => {
    const { transaction, fallbackDeploy } = buildCep18TransferTransactions(params, '2.0.0');
    const txJson = transaction.toJSON() as unknown as Record<string, any>;
    expect(txJson.payload.pricing_mode.PaymentLimited.payment_amount).toBe(3000000000);

    const paymentArgs = (Deploy.toJSON(fallbackDeploy) as any).payment.ModuleBytes.args;
    // U512 CLValue: `04` length prefix + little-endian 0xb2d05e00 = 3000000000
    expect(Object.fromEntries(paymentArgs).amount.bytes).toBe('04005ed0b2');
  });

  it.each(['2.0.0', '1.5.8'])(
    '%s: without a version, both forms hash like the SDK 5.3.1 builders',
    apiVersion => {
      const { transaction, fallbackDeploy } = buildCep18TransferTransactions(params, apiVersion);
      const sdkParams = {
        chainName: 'casper',
        contractPackageHash: PKG,
        paymentAmount: '3000000000',
        recipientPublicKeyHex: recipient,
        senderPublicKeyHex: sender,
        transferAmount: '25000000000',
        timestamp: TS,
      };

      expect(transaction.hash.toHex()).toBe(
        makeCep18TransferTransaction({
          ...sdkParams,
          casperNetworkApiVersion: apiVersion,
        }).hash.toHex(),
      );
      expect(fallbackDeploy.hash.toHex()).toBe(makeCep18TransferDeploy(sdkParams).hash.toHex());
    },
  );

  it('pins the version and major in the V1 tx and the version in the fallback deploy', () => {
    const { transaction, fallbackDeploy } = buildCep18TransferTransactions(
      { ...params, contractVersion: 3, protocolVersionMajor: 2 },
      '2.0.0',
    );

    const target = transaction.target.stored?.id?.byPackageHash;
    expect(target?.version).toBe(3);
    expect(target?.protocolVersionMajor).toBe(2);
    expect(fallbackDeploy.session.storedVersionedContractByHash?.version).toBe(3);
  });

  it('1.x: pins the version in the deploy-wrapped transaction', () => {
    const { transaction } = buildCep18TransferTransactions(
      { ...params, contractVersion: 3, protocolVersionMajor: 2 },
      '1.5.8',
    );

    expect(transaction.getDeploy()?.session.storedVersionedContractByHash?.version).toBe(3);
  });

  it('maps network to chain name via CasperSdkNetworkName', () => {
    const { transaction } = buildCep18TransferTransactions(
      { ...params, network: 'testnet' },
      '2.0.0',
    );
    expect(transaction.chainName).toBe(CasperSdkNetworkName.testnet);
  });
});

describe('buildAuctionManagerTransactions', () => {
  const params = {
    network: 'testnet' as const,
    delegatorPublicKeyHex: sender,
    validatorPublicKeyHex: recipient,
    amountMotes: '500000000000',
    paymentAmountMotes: '2500000000',
    timestamp: TS,
  };

  it.each([
    ['DELEGATE', 'Delegate', 'delegate'] as const,
    ['UNDELEGATE', 'Undelegate', 'undelegate'] as const,
  ])(
    '%s maps to the SDK entry point on both tx and fallback, without a new-validator arg',
    (entryPoint, txEntryPoint, fallbackEntryPoint) => {
      const { transaction, fallbackDeploy } = buildAuctionManagerTransactions(
        { ...params, entryPoint, newValidatorPublicKeyHex: recipient },
        '2.0.0',
      );

      const txJson = transaction.toJSON() as unknown as Record<string, any>;
      expect(txJson.payload.fields.entry_point).toBe(txEntryPoint);
      const txArgNames = txJson.payload.fields.args.Named.map(([name]: [string]) => name);
      expect(txArgNames).not.toContain('new_validator');

      const fallbackJson = Deploy.toJSON(fallbackDeploy!) as any;
      expect(fallbackJson.session.StoredContractByHash.entry_point).toBe(fallbackEntryPoint);
    },
  );

  it('REDELEGATE passes newValidatorPublicKeyHex through to both tx and fallback', () => {
    const newValidator = PrivateKey.generate(KeyAlgorithm.ED25519).publicKey.toHex();
    const { transaction, fallbackDeploy } = buildAuctionManagerTransactions(
      { ...params, entryPoint: 'REDELEGATE', newValidatorPublicKeyHex: newValidator },
      '2.0.0',
    );

    const txJson = transaction.toJSON() as unknown as Record<string, any>;
    expect(txJson.payload.fields.entry_point).toBe('Redelegate');
    const txArgNames = txJson.payload.fields.args.Named.map(([name]: [string]) => name);
    expect(txArgNames).toContain('new_validator');

    const fallbackJson = Deploy.toJSON(fallbackDeploy!) as any;
    expect(fallbackJson.session.StoredContractByHash.entry_point).toBe('redelegate');
    const fallbackArgNames = fallbackJson.session.StoredContractByHash.args.map(
      ([name]: [string]) => name,
    );
    expect(fallbackArgNames).toContain('new_validator');
  });

  it('1.x: deploy-wrapped transaction, byte-equal to a direct SDK deploy build', () => {
    const { transaction, fallbackDeploy } = buildAuctionManagerTransactions(
      { ...params, entryPoint: 'DELEGATE' },
      '1.5.8',
    );
    const deploy = transaction.getDeploy();
    expect(deploy).toBeTruthy();
    expect(fallbackDeploy).toBeInstanceOf(Deploy);

    const direct = makeAuctionManagerDeploy({
      amount: '500000000000',
      paymentAmount: '2500000000',
      chainName: CasperNetworkName.Testnet,
      contractEntryPoint: AuctionManagerEntryPoint.delegate,
      delegatorPublicKeyHex: sender,
      validatorPublicKeyHex: recipient,
      timestamp: TS,
    });
    expect(JSON.stringify(Deploy.toJSON(deploy as Deploy))).toBe(
      JSON.stringify(Deploy.toJSON(direct)),
    );
  });

  it('devnet on 2.x: builds the TransactionV1 without a fallback Deploy', () => {
    const { transaction, fallbackDeploy } = buildAuctionManagerTransactions(
      { ...params, network: 'devnet', entryPoint: 'DELEGATE' },
      '2.0.0',
    );

    expect(transaction.getTransactionV1()?.payload.chainName).toBe('dev-net');
    expect(fallbackDeploy).toBeUndefined();
  });

  it('devnet on 1.x: throws, a Deploy needing an auction contract hash', () => {
    expect(() =>
      buildAuctionManagerTransactions(
        { ...params, network: 'devnet', entryPoint: 'DELEGATE' },
        '1.5.8',
      ),
    ).toThrow();
  });

  it('gasPrice defaults to 1 when omitted', () => {
    const { transaction, fallbackDeploy } = buildAuctionManagerTransactions(
      { ...params, entryPoint: 'DELEGATE' },
      '2.0.0',
    );
    const txJson = transaction.toJSON() as unknown as Record<string, any>;
    expect(txJson.payload.pricing_mode.PaymentLimited.gas_price_tolerance).toBe(1);
    expect((Deploy.toJSON(fallbackDeploy!) as any).header.gas_price).toBe(1);
  });
});

describe('buildNftTransferTransactions', () => {
  const params = {
    network: 'mainnet' as const,
    contractPackageHash: PKG,
    nftStandard: 'CEP78' as const,
    senderPublicKeyHex: sender,
    recipientPublicKeyHex: recipient,
    paymentAmountMotes: '15000000000',
    tokenId: '1',
    timestamp: TS,
  };

  it('fallback deploy is byte-equal to the legacy "1.5.8" hack (D11)', () => {
    const { fallbackDeploy } = buildNftTransferTransactions(params, '2.0.0');
    const legacy = makeNftTransferTransaction({
      chainName: 'casper',
      contractPackageHash: PKG,
      nftStandard: NFTTokenStandard.CEP78,
      paymentAmount: '15000000000',
      recipientPublicKeyHex: recipient,
      senderPublicKeyHex: sender,
      tokenId: '1',
      timestamp: TS,
      casperNetworkApiVersion: '1.5.8',
      gasPrice: 1,
    }).getDeploy();
    expect(JSON.stringify(Deploy.toJSON(fallbackDeploy))).toBe(
      JSON.stringify(Deploy.toJSON(legacy as Deploy)),
    );
  });

  it('1.x: deploy-wrapped transaction, byte-equal to a direct SDK deploy build', () => {
    const { transaction, fallbackDeploy } = buildNftTransferTransactions(params, '1.5.8');
    const deploy = transaction.getDeploy();
    expect(deploy).toBeTruthy();
    expect(fallbackDeploy).toBeInstanceOf(Deploy);

    const direct = makeNftTransferDeploy({
      chainName: 'casper',
      contractPackageHash: PKG,
      nftStandard: NFTTokenStandard.CEP78,
      paymentAmount: '15000000000',
      recipientPublicKeyHex: recipient,
      senderPublicKeyHex: sender,
      tokenId: '1',
      timestamp: TS,
      gasPrice: 1,
    });
    expect(JSON.stringify(Deploy.toJSON(deploy as Deploy))).toBe(
      JSON.stringify(Deploy.toJSON(direct)),
    );
  });

  it('pins both forms to the given package version', () => {
    const { transaction, fallbackDeploy } = buildNftTransferTransactions(
      { ...params, contractVersion: 4, protocolVersionMajor: 2 },
      '2.0.0',
    );
    const target = transaction.target.stored?.id.byPackageHash;

    expect(target?.version).toBe(4);
    expect(target?.protocolVersionMajor).toBe(2);
    expect(fallbackDeploy.session.storedVersionedContractByHash?.version).toBe(4);
  });

  it('1.x: pins the Deploy-derived transaction to the given version', () => {
    const { transaction } = buildNftTransferTransactions(
      { ...params, contractVersion: 4, protocolVersionMajor: 2 },
      '1.5.8',
    );

    expect(transaction.getDeploy()?.session.storedVersionedContractByHash?.version).toBe(4);
  });

  it('CEP95, 2.x: V1 tx entry point transfer_from', () => {
    const { transaction } = buildNftTransferTransactions(
      { ...params, nftStandard: 'CEP95' },
      '2.0.0',
    );
    const json = transaction.toJSON() as unknown as Record<string, any>;
    expect(json.payload.fields.entry_point).toEqual({ Custom: 'transfer_from' });
  });

  it('tokenId sets is_hash_identifier_mode false and forwards token_id', () => {
    const { transaction } = buildNftTransferTransactions(params, '2.0.0');
    const args = (transaction.toJSON() as unknown as Record<string, any>).payload.fields.args.Named;
    const byName = Object.fromEntries(args);
    expect(byName.is_hash_identifier_mode.bytes).toBe('00');
    expect(byName.token_id).toBeDefined();
    expect(byName.token_hash).toBeUndefined();
  });

  it('tokenHash sets is_hash_identifier_mode true and forwards token_hash', () => {
    const { transaction } = buildNftTransferTransactions(
      { ...params, tokenId: undefined, tokenHash: 'deadbeef' },
      '2.0.0',
    );
    const args = (transaction.toJSON() as unknown as Record<string, any>).payload.fields.args.Named;
    const byName = Object.fromEntries(args);
    expect(byName.is_hash_identifier_mode.bytes).toBe('01');
    expect(byName.token_hash).toBeDefined();
    expect(byName.token_id).toBeUndefined();
  });

  it('throws when neither tokenId nor tokenHash is provided', () => {
    expect(() => buildNftTransferTransactions({ ...params, tokenId: undefined }, '2.0.0')).toThrow(
      /Specify either tokenId or tokenHash/,
    );
  });
});

describe('constants moved next to the SDK (D13)', () => {
  it('auction entry point map matches the SDK enum', () => {
    expect(AuctionManagerEntryPointMap).toEqual({
      DELEGATE: AuctionManagerEntryPoint.delegate,
      UNDELEGATE: AuctionManagerEntryPoint.undelegate,
      REDELEGATE: AuctionManagerEntryPoint.redelegate,
    });
  });

  it('CasperSdkNetworkName values equal the SDK CasperNetworkName values', () => {
    expect(CasperSdkNetworkName).toEqual({
      mainnet: CasperNetworkName.Mainnet,
      testnet: CasperNetworkName.Testnet,
      devnet: CasperNetworkName.DevNet,
      integration: CasperNetworkName.Integration,
    });
  });
});

describe('barrel discipline', () => {
  it('is not re-exported from the SDK-free casperSdk barrel', () => {
    expect(
      (casperSdkBarrel as Record<string, unknown>).buildCsprTransferTransactions,
    ).toBeUndefined();
  });
});

describe('unknown network', () => {
  const network = 'foo' as CasperNetwork;
  const UNKNOWN = 'Unknown Casper network "foo"';

  it.each(['2.0.0', '1.5.8'])('refuses a CSPR transfer (API %s)', version => {
    expect(() =>
      buildCsprTransferTransactions(
        {
          network,
          senderPublicKeyHex: sender,
          recipientPublicKeyHex: recipient,
          transferAmountMotes: '1',
          timestamp: TS,
        },
        version,
      ),
    ).toThrow(UNKNOWN);
  });

  it('refuses a CEP-18 transfer', () => {
    expect(() =>
      buildCep18TransferTransactions(
        {
          network,
          contractPackageHash: PKG,
          senderPublicKeyHex: sender,
          recipientPublicKeyHex: recipient,
          transferAmountMotes: '1',
          paymentAmountMotes: '1',
          timestamp: TS,
        },
        '2.0.0',
      ),
    ).toThrow(UNKNOWN);
  });

  it('refuses an NFT transfer', () => {
    expect(() =>
      buildNftTransferTransactions(
        {
          network,
          contractPackageHash: PKG,
          nftStandard: 'CEP78',
          senderPublicKeyHex: sender,
          recipientPublicKeyHex: recipient,
          paymentAmountMotes: '15000000000',
          tokenId: '1',
          timestamp: TS,
        },
        '2.0.0',
      ),
    ).toThrow(UNKNOWN);
  });

  it('refuses an auction call', () => {
    expect(() =>
      buildAuctionManagerTransactions(
        {
          network,
          entryPoint: 'DELEGATE',
          delegatorPublicKeyHex: sender,
          validatorPublicKeyHex: recipient,
          amountMotes: '500000000000',
          paymentAmountMotes: '2500000000',
          timestamp: TS,
        },
        '2.0.0',
      ),
    ).toThrow(UNKNOWN);
  });
});

describe('one parameter set', () => {
  const NEW_VALIDATOR = PrivateKey.generate(KeyAlgorithm.ED25519).publicKey.toHex();
  const VALIDATOR = PrivateKey.generate(KeyAlgorithm.ED25519).publicKey.toHex();

  const builds = {
    cspr: (over: object, api: string) =>
      buildCsprTransferTransactions(
        {
          network: 'testnet',
          senderPublicKeyHex: sender,
          recipientPublicKeyHex: recipient,
          transferAmountMotes: '2500000000',
          timestamp: TS,
          ...over,
        },
        api,
      ),
    cep18: (over: object, api: string) =>
      buildCep18TransferTransactions(
        {
          network: 'testnet',
          contractPackageHash: PKG,
          senderPublicKeyHex: sender,
          recipientPublicKeyHex: recipient,
          transferAmountMotes: '1000',
          paymentAmountMotes: '1500000000',
          timestamp: TS,
          ...over,
        },
        api,
      ),
    nft: (over: object, api: string) =>
      buildNftTransferTransactions(
        {
          network: 'testnet',
          contractPackageHash: PKG,
          nftStandard: 'CEP78',
          senderPublicKeyHex: sender,
          recipientPublicKeyHex: recipient,
          paymentAmountMotes: '3000000000',
          tokenId: '7',
          timestamp: TS,
          ...over,
        },
        api,
      ),
    auction: (over: object, api: string) =>
      buildAuctionManagerTransactions(
        {
          network: 'testnet',
          entryPoint: 'DELEGATE',
          delegatorPublicKeyHex: sender,
          validatorPublicKeyHex: VALIDATOR,
          amountMotes: '500000000000',
          paymentAmountMotes: '2500000000',
          timestamp: TS,
          ...over,
        },
        api,
      ),
  };

  describe.each(Object.entries(builds))('%s', (_name, build) => {
    it.each(['2.0.0', '1.5.8'])('forwards gasPrice to both forms on API %s', api => {
      const { transaction, fallbackDeploy } = build({ gasPrice: 3 }, api);

      expect(transaction.pricingMode.paymentLimited?.gasPriceTolerance).toBe(3);
      expect(fallbackDeploy!.header.gasPrice).toBe(3);
    });

    it('gives both forms one timestamp when none is passed', () => {
      const RealDate = Date;
      let tick = 0;
      class TickingDate extends RealDate {
        constructor(...args: ConstructorParameters<DateConstructor> | []) {
          if (args.length === 0) {
            super(RealDate.now() + tick++);
          } else {
            super(...(args as ConstructorParameters<DateConstructor>));
          }
        }

        static override now() {
          return RealDate.now() + tick++;
        }
      }
      global.Date = TickingDate as DateConstructor;

      try {
        const { transaction, fallbackDeploy } = build({ timestamp: undefined }, '2.0.0');

        expect(transaction.timestamp).toEqual(Transaction.fromDeploy(fallbackDeploy!).timestamp);
      } finally {
        global.Date = RealDate;
      }
    });
  });

  describe.each(['2.0.0', '1.5.8'])('auction on API %s', api => {
    it.each(['DELEGATE', 'UNDELEGATE'] as const)(
      'leaves new_validator out of %s even when one is passed',
      entryPoint => {
        const { transaction, fallbackDeploy } = builds.auction(
          { entryPoint, newValidatorPublicKeyHex: NEW_VALIDATOR },
          api,
        );

        expect(transaction.args.getByName('new_validator')).toBeUndefined();
        expect(
          Transaction.fromDeploy(fallbackDeploy!).args.getByName('new_validator'),
        ).toBeUndefined();
      },
    );

    it('puts new_validator on both forms of a redelegate', () => {
      const { transaction, fallbackDeploy } = builds.auction(
        { entryPoint: 'REDELEGATE', newValidatorPublicKeyHex: NEW_VALIDATOR },
        api,
      );

      expect(transaction.args.getByName('new_validator')).toBeDefined();
      expect(Transaction.fromDeploy(fallbackDeploy!).args.getByName('new_validator')).toBeDefined();
    });

    it('refuses a redelegate without a new validator', () => {
      expect(() => builds.auction({ entryPoint: 'REDELEGATE' }, api)).toThrow(
        'Missing newValidatorPublicKeyHex param',
      );
    });
  });
});
