import {
  AuctionManagerEntryPoint,
  ContractHash,
  Deploy,
  ExecutableDeployItem,
  FutureEraScheduling,
  FutureTimestampScheduling,
  KeyAlgorithm,
  makeAuctionManagerDeploy,
  makeCep18TransferDeploy,
  makeCsprTransferDeploy,
  ModuleBytes,
  PrivateKey,
  StoredContractByHash,
  StoredTarget,
  StoredVersionedContractByHash,
  Timestamp,
  Transaction,
  TransactionEntryPoint,
  TransactionEntryPointEnum,
  TransactionInvocationTarget,
  TransactionRuntime,
  TransactionScheduling,
  TransactionTarget,
  TransactionV1,
  TransactionV1Payload,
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

const fallbackOf = (built: IBuiltCasperTransaction) =>
  Transaction.fromDeploy(built.fallbackDeploy!);

const OTHER_CONTRACT = 'ee'.repeat(32);
const WASM = Uint8Array.from([0x00, 0x61, 0x73, 0x6d]);

const withBody = (
  deploy: Deploy,
  body: { payment?: ExecutableDeployItem; session?: ExecutableDeployItem },
) =>
  Transaction.fromDeploy(
    Deploy.makeDeploy(
      deploy.header,
      body.payment ?? deploy.payment,
      body.session ?? deploy.session,
    ),
  );

const item = (variants: Partial<ExecutableDeployItem>) =>
  Object.assign(new ExecutableDeployItem(), variants);

/** A copy of `deploy` whose header and hash are those of `hidden`; its body stays visible. */
const withHiddenBody = (deploy: Deploy, hidden: Deploy) => {
  const tampered = Deploy.fromJSON(Deploy.toJSON(deploy));
  tampered.header.bodyHash = hidden.header.bodyHash;
  tampered.hash = hidden.hash;
  return tampered;
};

/** `built`'s V1 rebuilt with the given payload fields replaced; its hash matches the new payload. */
const rebuiltV1 = (
  built: IBuiltCasperTransaction,
  over: Partial<{
    target: TransactionTarget;
    entryPoint: TransactionEntryPoint;
    scheduling: TransactionScheduling;
  }>,
) => {
  const { payload } = built.transaction.getTransactionV1()!;
  return Transaction.fromTransactionV1(
    TransactionV1.makeTransactionV1(
      TransactionV1Payload.build({
        initiatorAddr: payload.initiatorAddr,
        args: payload.fields.args,
        ttl: payload.ttl,
        pricingMode: payload.pricingMode,
        timestamp: payload.timestamp,
        chainName: payload.chainName,
        transactionTarget: over.target ?? payload.fields.target,
        entryPoint: over.entryPoint ?? payload.fields.entryPoint,
        scheduling: over.scheduling ?? payload.fields.scheduling,
      }),
    ),
  );
};

const storedTargetOf = (built: IBuiltCasperTransaction) =>
  built.transaction.getTransactionV1()!.payload.fields.target.stored!;

const withStoredTarget = (built: IBuiltCasperTransaction, over: Partial<StoredTarget>) =>
  rebuiltV1(built, {
    target: new TransactionTarget(
      undefined,
      Object.assign(new StoredTarget(), storedTargetOf(built), over),
    ),
  });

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

    it('a V1 rebuilt from its own payload', () => {
      const built = cep18();
      expect(() => assertFallbackEquivalent(rebuiltV1(built, {}), fallbackOf(built))).not.toThrow();
    });

    it('a V1 pinned to another protocol major: the caller confirms the version-only pin', () => {
      expect(() =>
        assertFallbackEquivalent(
          cep18({ protocolVersionMajor: 1 }).transaction,
          fallbackOf(cep18()),
        ),
      ).not.toThrow();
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
    it('args the fallback adds', () =>
      expectMismatch(
        () => assertFallbackEquivalent(cspr().transaction, fallbackOf(cspr({ memo: '5' }))),
        'args',
      ));
    it('entryPoint on a package', () => {
      const built = nft({ nftStandard: 'CEP95' });
      const versioned = built.fallbackDeploy.session.storedVersionedContractByHash!;
      expectMismatch(
        () =>
          assertFallbackEquivalent(
            built.transaction,
            withBody(built.fallbackDeploy, {
              session: item({
                storedVersionedContractByHash: new StoredVersionedContractByHash(
                  versioned.hash,
                  'transfer',
                  versioned.args,
                  versioned.version,
                ),
              }),
            }),
          ),
        'entryPoint',
      );
    });
    it.each([
      ['pinned V1, unpinned fallback', { contractVersion: 3 }, { contractVersion: undefined }],
      ['unpinned V1, pinned fallback', { contractVersion: undefined }, { contractVersion: 3 }],
    ])('target version, %s', (_name, tx, fallback) =>
      expectMismatch(
        () => assertFallbackEquivalent(cep18(tx).transaction, fallbackOf(cep18(fallback))),
        'target',
      ),
    );
    it.each([
      [
        'a future timestamp',
        new TransactionScheduling(
          undefined,
          undefined,
          new FutureTimestampScheduling(Timestamp.fromJSON(TS2)),
        ),
      ],
      ['a future era', new TransactionScheduling(undefined, new FutureEraScheduling(42))],
    ])('scheduling: %s', (_name, scheduling) =>
      expectMismatch(
        () => assertFallbackEquivalent(rebuiltV1(cspr(), { scheduling }), fallbackOf(cspr())),
        'scheduling',
      ),
    );
    it('target runtime', () =>
      expectMismatch(
        () =>
          assertFallbackEquivalent(
            withStoredTarget(cep18(), { runtime: TransactionRuntime.vmCasperV2() }),
            fallbackOf(cep18()),
          ),
        'target',
      ));
    it('a native entry point that is neither a transfer nor an auction call', () =>
      expectMismatch(
        () =>
          assertFallbackEquivalent(
            rebuiltV1(cspr(), {
              entryPoint: new TransactionEntryPoint(TransactionEntryPointEnum.AddBid),
            }),
            fallbackOf(cspr()),
          ),
        'target',
      ));
    it('a stored target addressed by contract hash', () => {
      const built = cep18();
      const id = Object.assign(new TransactionInvocationTarget(), {
        byHash: storedTargetOf(built).id.byPackageHash!.addr,
      });
      expectMismatch(
        () => assertFallbackEquivalent(withStoredTarget(built, { id }), fallbackOf(built)),
        'target',
      );
    });
  });
  describe('refuses a fallback whose item sets more than one variant', () => {
    /** The SDK will not wrap such a Deploy, so the variant is added after wrapping. */
    const withSecondVariant = (
      deploy: Deploy,
      part: 'session' | 'payment',
      extra: Partial<ExecutableDeployItem>,
    ) => {
      const tampered = Transaction.fromDeploy(Deploy.fromJSON(Deploy.toJSON(deploy)));
      Object.assign(tampered.getDeploy()![part], extra);
      return tampered;
    };

    it('a CSPR session that also carries module bytes', () => {
      const built = cspr();
      const { args } = built.fallbackDeploy.session.transfer!;

      expectMismatch(
        () =>
          assertFallbackEquivalent(
            built.transaction,
            withSecondVariant(built.fallbackDeploy, 'session', {
              moduleBytes: new ModuleBytes(WASM, args),
            }),
          ),
        'hash',
      );
    });

    it('a CEP-18 session that also calls another contract by hash', () => {
      const built = cep18();
      const versioned = built.fallbackDeploy.session.storedVersionedContractByHash!;

      expectMismatch(
        () =>
          assertFallbackEquivalent(
            built.transaction,
            withSecondVariant(built.fallbackDeploy, 'session', {
              storedContractByHash: new StoredContractByHash(
                ContractHash.newContract(OTHER_CONTRACT),
                versioned.entryPoint,
                versioned.args,
              ),
            }),
          ),
        'hash',
      );
    });

    it('an auction session that also carries module bytes', () => {
      const built = auction();
      const { args } = built.fallbackDeploy!.session.storedContractByHash!;

      expectMismatch(
        () =>
          assertFallbackEquivalent(
            built.transaction,
            withSecondVariant(built.fallbackDeploy!, 'session', {
              moduleBytes: new ModuleBytes(WASM, args),
            }),
          ),
        'hash',
      );
    });

    it('standard payment that also calls a stored contract', () => {
      const built = cep18();

      expectMismatch(
        () =>
          assertFallbackEquivalent(
            built.transaction,
            withSecondVariant(built.fallbackDeploy, 'payment', {
              storedContractByHash: new StoredContractByHash(
                ContractHash.newContract(OTHER_CONTRACT),
                'pay',
                built.fallbackDeploy.payment.getArgs(),
              ),
            }),
          ),
        'hash',
      );
    });
  });

  describe('refuses a fallback whose bytes say something else', () => {
    it('a module-bytes session carrying the transfer args', () => {
      const built = cspr();
      expectMismatch(
        () =>
          assertFallbackEquivalent(
            built.transaction,
            withBody(built.fallbackDeploy, {
              session: item({
                moduleBytes: new ModuleBytes(WASM, built.fallbackDeploy.session.transfer!.args),
              }),
            }),
          ),
        'target',
      );
    });

    it('a delegate call on a contract other than the auction', () =>
      expectMismatch(
        () =>
          assertFallbackEquivalent(
            auction().transaction,
            Transaction.fromDeploy(
              makeAuctionManagerDeploy({
                contractEntryPoint: AuctionManagerEntryPoint.delegate,
                delegatorPublicKeyHex: sender,
                validatorPublicKeyHex: validator,
                amount: '500000000000',
                paymentAmount: '2500000000',
                chainName: 'casper-test' as never,
                contractHash: OTHER_CONTRACT,
                timestamp: TS,
              }),
            ),
          ),
        'target',
      ));

    it('payment code instead of standard payment', () => {
      const built = cep18();
      expectMismatch(
        () =>
          assertFallbackEquivalent(
            built.transaction,
            withBody(built.fallbackDeploy, {
              payment: item({
                moduleBytes: new ModuleBytes(WASM, built.fallbackDeploy.payment.getArgs()),
              }),
            }),
          ),
        'payment',
      );
    });

    it('a header that commits to a hidden body', () => {
      const built = cspr();
      const hidden = cspr({ transferAmountMotes: '999999999999' }).fallbackDeploy;
      expectMismatch(
        () =>
          assertFallbackEquivalent(
            built.transaction,
            Transaction.fromDeploy(withHiddenBody(built.fallbackDeploy, hidden)),
          ),
        'hash',
      );
    });

    it("a Deploy-backed transaction showing another body under the fallback's hash", () => {
      const built = cspr({}, '1.5.8');
      const otherBody = cspr({ transferAmountMotes: '999999999999' }, '1.5.8').fallbackDeploy;
      expectMismatch(
        () =>
          assertFallbackEquivalent(
            Transaction.fromDeploy(withHiddenBody(otherBody, built.fallbackDeploy)),
            fallbackOf(built),
          ),
        'hash',
      );
    });

    it("a Deploy-backed fallback wrapper carrying the transaction's hash around another Deploy", () => {
      const built = cspr({}, '1.5.8');
      const forged = Transaction.fromDeploy(
        cspr({ transferAmountMotes: '999999999999' }, '1.5.8').fallbackDeploy,
      );
      forged.hash = built.transaction.hash;
      expectMismatch(() => assertFallbackEquivalent(built.transaction, forged), 'hash');
    });

    it('a V1 whose hash is not the hash of its payload', () => {
      const tx = cspr().transaction;
      tx.getTransactionV1()!.hash = cspr({ memo: '1' }).transaction.getTransactionV1()!.hash;
      expectMismatch(() => assertFallbackEquivalent(tx, fallbackOf(cspr())), 'hash');
    });

    it('a V1 wrapper whose args differ from its payload', () => {
      const elsewhere = cspr({ recipientPublicKeyHex: otherSender });
      const tx = cspr().transaction;
      tx.args = elsewhere.transaction.args;
      expectMismatch(() => assertFallbackEquivalent(tx, fallbackOf(elsewhere)), 'args');
    });

    it('a fallback wrapper whose timestamp differs from its Deploy header', () => {
      const fallback = fallbackOf(cspr({ timestamp: TS2 }));
      fallback.timestamp = cspr().transaction.timestamp;
      expectMismatch(() => assertFallbackEquivalent(cspr().transaction, fallback), 'timestamp');
    });
  });
});
