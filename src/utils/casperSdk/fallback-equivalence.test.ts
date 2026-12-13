import {
  KeyAlgorithm,
  makeCep18TransferDeploy,
  makeCsprTransferDeploy,
  PrivateKey,
  Transaction,
} from 'casper-js-sdk';
import { FallbackDeployMismatchError, FallbackDeployMismatchField } from '../../domain';
import { assertFallbackEquivalent } from './fallback-equivalence';
import {
  buildAuctionManagerTransactions,
  buildCep18TransferTransactions,
  buildCsprTransferTransactions,
  buildNftTransferTransactions,
  IBuiltCasperTransaction,
} from './tx-builders';

const TS = '2026-01-01T00:00:00.000Z';
const TS2 = '2026-01-01T00:00:01.000Z';
const sender = PrivateKey.generate(KeyAlgorithm.SECP256K1).publicKey.toHex();
const otherSender = PrivateKey.generate(KeyAlgorithm.SECP256K1).publicKey.toHex();
const recipient = PrivateKey.generate(KeyAlgorithm.ED25519).publicKey.toHex();
const validator = PrivateKey.generate(KeyAlgorithm.ED25519).publicKey.toHex();
const newValidator = PrivateKey.generate(KeyAlgorithm.ED25519).publicKey.toHex();
const PKG = 'b2ec4f982efa8643c979cb3ab42ad1a18851c2e6f91804cd3e65c079679bdc59';
const PKG2 = 'c3fd5a093ffb9754d080dc4bc53be2b29962d3f7fa2915de4f76d18a78acef60';

const cspr = (over: object = {}, api = '2.0.0') =>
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
  );
const cep18 = (over: object = {}, api = '2.0.0') =>
  buildCep18TransferTransactions(
    {
      network: 'testnet',
      contractPackageHash: PKG,
      senderPublicKeyHex: sender,
      recipientPublicKeyHex: recipient,
      transferAmountMotes: '1000',
      paymentAmountMotes: '1500000000',
      timestamp: TS,
      contractVersion: 3,
      protocolVersionMajor: 2,
      ...over,
    },
    api,
  );
const nft = (over: object = {}, api = '2.0.0') =>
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
  );
const auction = (over: object = {}, api = '2.0.0') =>
  buildAuctionManagerTransactions(
    {
      network: 'testnet',
      entryPoint: 'DELEGATE',
      delegatorPublicKeyHex: sender,
      validatorPublicKeyHex: validator,
      amountMotes: '500000000000',
      paymentAmountMotes: '2500000000',
      timestamp: TS,
      ...over,
    },
    api,
  );

const fallbackOf = (built: IBuiltCasperTransaction) => Transaction.fromDeploy(built.fallbackDeploy);

const expectMismatch = (run: () => void, field: FallbackDeployMismatchField) => {
  let thrown: unknown;
  try {
    run();
  } catch (e) {
    thrown = e;
  }
  expect(thrown).toBeInstanceOf(FallbackDeployMismatchError);
  expect((thrown as FallbackDeployMismatchError).field).toBe(field);
};

describe('assertFallbackEquivalent', () => {
  describe('accepts the pairs the builders produce', () => {
    it.each([
      ['CSPR, no memo', () => cspr()],
      ['CSPR, memo 0', () => cspr({ memo: '0' })],
      ['CSPR, memo 777', () => cspr({ memo: '777' })],
      ['CSPR, gasPrice 3', () => cspr({ gasPrice: 3 })],
      ['CEP-18, pinned', () => cep18()],
      ['NFT CEP-47', () => nft({ nftStandard: 'CEP47' })],
      ['NFT CEP-78 tokenId', () => nft()],
      ['NFT CEP-78 tokenHash', () => nft({ tokenId: undefined, tokenHash: 'abc' })],
      ['NFT CEP-95', () => nft({ nftStandard: 'CEP95' })],
      ['auction delegate', () => auction()],
      ['auction undelegate', () => auction({ entryPoint: 'UNDELEGATE' })],
      [
        'auction redelegate',
        () => auction({ entryPoint: 'REDELEGATE', newValidatorPublicKeyHex: newValidator }),
      ],
      ['CSPR 1.x', () => cspr({}, '1.5.8')],
      ['CEP-18 1.x', () => cep18({}, '1.5.8')],
      ['NFT 1.x', () => nft({}, '1.5.8')],
      ['auction 1.x', () => auction({}, '1.5.8')],
    ])('%s', (_name, build) => {
      const built = build();
      expect(() => assertFallbackEquivalent(built.transaction, fallbackOf(built))).not.toThrow();
    });

    it('a Deploy-backed transaction and its own Deploy', () => {
      const deploy = makeCep18TransferDeploy({
        contractPackageHash: PKG,
        senderPublicKeyHex: sender,
        recipientPublicKeyHex: recipient,
        transferAmount: '1000',
        paymentAmount: '1500000000',
        chainName: 'casper-test',
        timestamp: TS,
      });
      expect(() =>
        assertFallbackEquivalent(Transaction.fromDeploy(deploy), Transaction.fromDeploy(deploy)),
      ).not.toThrow();
    });
  });

  describe('names the first field that differs', () => {
    it('kind', () =>
      expectMismatch(
        () => assertFallbackEquivalent(cspr().transaction, cspr().transaction),
        'kind',
      ));
    it('hash', () =>
      expectMismatch(
        () =>
          assertFallbackEquivalent(
            cspr({}, '1.5.8').transaction,
            fallbackOf(cspr({ timestamp: TS2 }, '1.5.8')),
          ),
        'hash',
      ));
    it('initiator', () =>
      expectMismatch(
        () =>
          assertFallbackEquivalent(
            cspr().transaction,
            fallbackOf(cspr({ senderPublicKeyHex: otherSender })),
          ),
        'initiator',
      ));
    it('chainName', () =>
      expectMismatch(
        () =>
          assertFallbackEquivalent(cspr().transaction, fallbackOf(cspr({ network: 'mainnet' }))),
        'chainName',
      ));
    it('timestamp', () =>
      expectMismatch(
        () => assertFallbackEquivalent(cspr().transaction, fallbackOf(cspr({ timestamp: TS2 }))),
        'timestamp',
      ));
    it('ttl', () =>
      expectMismatch(
        () =>
          assertFallbackEquivalent(
            cspr().transaction,
            Transaction.fromDeploy(
              makeCsprTransferDeploy({
                chainName: 'casper-test',
                senderPublicKeyHex: sender,
                recipientPublicKeyHex: recipient,
                transferAmount: '2500000000',
                timestamp: TS,
                ttl: 60000,
              }),
            ),
          ),
        'ttl',
      ));
    it('gasPrice', () =>
      expectMismatch(
        () => assertFallbackEquivalent(cspr().transaction, fallbackOf(cspr({ gasPrice: 2 }))),
        'gasPrice',
      ));
    it('payment', () =>
      expectMismatch(
        () =>
          assertFallbackEquivalent(
            cep18().transaction,
            fallbackOf(cep18({ paymentAmountMotes: '3000000000' })),
          ),
        'payment',
      ));
    it('target package', () =>
      expectMismatch(
        () =>
          assertFallbackEquivalent(
            cep18().transaction,
            fallbackOf(cep18({ contractPackageHash: PKG2 })),
          ),
        'target',
      ));
    it('target version', () =>
      expectMismatch(
        () =>
          assertFallbackEquivalent(cep18().transaction, fallbackOf(cep18({ contractVersion: 4 }))),
        'target',
      ));
    it('entryPoint', () =>
      expectMismatch(
        () =>
          assertFallbackEquivalent(
            auction().transaction,
            fallbackOf(auction({ entryPoint: 'UNDELEGATE' })),
          ),
        'entryPoint',
      ));
    it('args value', () =>
      expectMismatch(
        () =>
          assertFallbackEquivalent(
            cspr().transaction,
            fallbackOf(cspr({ transferAmountMotes: '2500000001' })),
          ),
        'args',
      ));
    it('args id', () =>
      expectMismatch(
        () => assertFallbackEquivalent(cspr({ memo: '0' }).transaction, fallbackOf(cspr())),
        'args',
      ));
  });
});
