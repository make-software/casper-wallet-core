import {
  Args,
  ContractCallBuilder,
  ContractHash,
  Deploy,
  DeployHeader,
  EntryPointType,
  ErrProcessHttpRequest,
  ExecutableDeployItem,
  HttpError,
  NativeTransferBuilder,
  PublicKey,
  RpcClient,
  RpcError,
  RpcRequest,
  RpcResponse,
  SessionBuilder,
  StoredVersionedContractByHash,
  Transaction,
} from 'casper-js-sdk';

import type { ILogger } from '../../domain';
import {
  createCep18DecimalsCaches,
  createContractEntryPointCaches,
  getEntryPointAuthorityReason,
  readCep18Decimals,
  resolvePackageEntryPoint,
  resolveTxTargetEntryPoint,
} from './entry-point-type';

const getTxTargetEntryPointType = async (tx: Transaction, client: RpcClient) =>
  (await resolveTxTargetEntryPoint(tx, client))?.entryPointType ?? null;

const SENDER = PublicKey.fromHex('01' + '11'.repeat(32));
const SENDER_ACCOUNT = `account-hash-${SENDER.accountHash().toHex()}`;
const PACKAGE = '31da928ef9830c5790867c16ea51a1cfb0ccef9da308b922037fe2a25a1da1ae';
const C1 = '7b7a6e6f1d30c83df4e7847302746a1c9f564476dc705f704c7a6429d17fe4c2';
const C2 = 'c2'.repeat(32);
const C3 = 'c3'.repeat(32);
const C4 = 'c4'.repeat(32);

const contract = (
  entryPoints: Array<[string, string]>,
  namedKeys: Array<{ name: string; key: string }> = [],
) => ({
  Contract: {
    contract_package_hash: `contract-package-${PACKAGE}`,
    contract_wasm_hash:
      'contract-wasm-514ccac4760dd89d6a83719e2163bc80c218266a9e4390c114cf73b23fcc5fc5',
    named_keys: namedKeys,
    entry_points: entryPoints.map(([name, type]) => ({
      name,
      args: [],
      ret: 'Unit',
      access: 'Public',
      entry_point_type: type,
    })),
    protocol_version: '2.2.4',
  },
});

/** `versions` are `[contractVersion, hash, protocolMajor = 2]`; `disabled` are `[major, version]`. */
const contractPackage = (
  versions: Array<[number, string] | [number, string, number]>,
  disabled: Array<[number, number]> = [],
  { locked = false }: { locked?: boolean } = {},
) => ({
  ContractPackage: {
    access_key: 'uref-ce6662b731a2b7dee0e7c70253d98a0bb7233b4b64172130bfee1b6c8dd2dfd2-007',
    versions: versions.map(([contractVersion, hash, major = 2]) => ({
      protocol_version_major: major,
      contract_version: contractVersion,
      contract_hash: `contract-${hash}`,
    })),
    disabled_versions: disabled,
    groups: [],
    lock_status: locked ? 'Locked' : 'Unlocked',
  },
});

const at = (key: string, path: string[] = []) => `${key}|${path.join('/')}`;

const entityAt = (hex: string) => `entity|entity-contract-${hex}`;

interface IFakeStatus {
  protocolVersion?: string;
  nextUpgrade?: string;
  error?: Error;
}

const fakeNode = (
  state: Record<string, unknown>,
  {
    status = {},
    entityError,
    failFirst,
    failOn = {},
  }: {
    status?: IFakeStatus;
    entityError?: Error;
    failFirst?: Error;
    failOn?: Record<string, Error>;
  } = {},
) => {
  const queries: string[] = [];
  const statusReads: string[] = [];
  const client = new RpcClient({
    processCall: async (req: RpcRequest) => {
      if (failFirst && queries.length === 0 && !statusReads.length) {
        queries.push('failed');
        throw failFirst;
      }
      if (req.method === 'info_get_status') {
        statusReads.push(req.method);
        if (status.error) {
          throw status.error;
        }
        const res = new RpcResponse();
        res.version = '2.0';
        res.id = req.id;
        res.result = {
          api_version: '2.0.0',
          protocol_version: status.protocolVersion ?? '2.0.0',
          ...(status.nextUpgrade
            ? { next_upgrade: { activation_point: 100, protocol_version: status.nextUpgrade } }
            : {}),
        };
        return res;
      }
      if (req.method === 'state_get_entity' && entityError) {
        throw entityError;
      }
      if (req.method === 'state_get_entity') {
        const addr = (req.params as any).entity_identifier.EntityAddr;
        const id = `entity|${addr}`;
        queries.push(id);
        const res = new RpcResponse();
        res.version = '2.0';
        res.id = req.id;
        if (id in state) {
          res.result = {
            api_version: '2.0.0',
            entity: { AddressableEntity: state[id] },
            merkle_proof: '',
          };
        } else {
          res.error = new RpcError(-32003, 'Query failed');
        }
        return res;
      }
      const { key, path } = req.params as { key: string; path: string[] };
      if (key in failOn) {
        throw failOn[key];
      }
      const id = at(key, path);
      queries.push(id);
      const res = new RpcResponse();
      res.version = '2.0';
      res.id = req.id;
      if (id in state) {
        res.result = {
          api_version: '2.0.0',
          block_header: null,
          stored_value: state[id],
          merkle_proof: '',
        };
      } else {
        res.error = new RpcError(-32003, 'Query failed');
      }
      return res;
    },
  });
  return { client, queries, statusReads };
};

const unreachableNode = (error: Error) =>
  new RpcClient({
    processCall: async () => {
      throw error;
    },
  });

const UNREACHABLE: Array<[string, Error]> = [
  ['no response', new Error(`${ErrProcessHttpRequest.message}, details: fetch failed`)],
  ['an HTTP error status', new HttpError(503, new Error('Service Unavailable'))],
  ['a body that is not JSON', new SyntaxError('Unexpected token < in JSON at position 0')],
];

const call = (target: (b: ContractCallBuilder) => ContractCallBuilder, entryPoint = 'transfer') =>
  target(new ContractCallBuilder().from(SENDER))
    .entryPoint(entryPoint)
    .runtimeArgs(Args.fromMap({}))
    .chainName('casper-test')
    .payment(1)
    .build();

const TWO_VERSIONS = {
  [at(`hash-${PACKAGE}`)]: contractPackage([
    [1, C1],
    [2, C2],
  ]),
  [at(`hash-${C1}`)]: contract([['transfer', 'Called']]),
  [at(`hash-${C2}`)]: contract([['transfer', 'Caller']]),
};

describe('resolveTxTargetEntryPoint: entry point type', () => {
  it.each([
    ['Caller', EntryPointType.Caller],
    ['Called', EntryPointType.Called],
    ['Session', EntryPointType.Session],
  ])('reads a %s entry point by contract hash', async (type, expected) => {
    const node = fakeNode({ [at(`hash-${C1}`)]: contract([['transfer', type]]) });

    await expect(
      getTxTargetEntryPointType(
        call(b => b.byHash(C1)),
        node.client,
      ),
    ).resolves.toBe(expected);
    expect(node.queries).toEqual([at(`hash-${C1}`)]);
  });

  it('follows a package to its highest version', async () => {
    const node = fakeNode(TWO_VERSIONS);

    await expect(
      getTxTargetEntryPointType(
        call(b => b.byPackageHash(PACKAGE)),
        node.client,
      ),
    ).resolves.toBe(EntryPointType.Caller);
    expect(node.queries).toEqual([at(`hash-${PACKAGE}`), at(`hash-${C2}`)]);
  });

  it('skips a disabled version', async () => {
    const node = fakeNode({
      ...TWO_VERSIONS,
      [at(`hash-${PACKAGE}`)]: contractPackage(
        [
          [1, C1],
          [2, C2],
        ],
        [[2, 2]],
      ),
    });

    await expect(
      getTxTargetEntryPointType(
        call(b => b.byPackageHash(PACKAGE)),
        node.client,
      ),
    ).resolves.toBe(EntryPointType.Called);
  });

  it('uses a pinned version', async () => {
    const node = fakeNode(TWO_VERSIONS);

    await expect(
      getTxTargetEntryPointType(
        call(b => b.byPackageHash(PACKAGE, 1)),
        node.client,
      ),
    ).resolves.toBe(EntryPointType.Called);
  });

  it('gives null for a pinned version the package does not have', async () => {
    const node = fakeNode(TWO_VERSIONS);

    await expect(
      getTxTargetEntryPointType(
        call(b => b.byPackageHash(PACKAGE, 5)),
        node.client,
      ),
    ).resolves.toBeNull();
    expect(node.queries).toEqual([at(`hash-${PACKAGE}`)]);
  });

  it('gives null when every version is disabled', async () => {
    const node = fakeNode({
      ...TWO_VERSIONS,
      [at(`hash-${PACKAGE}`)]: contractPackage(
        [
          [1, C1],
          [2, C2],
        ],
        [
          [2, 1],
          [2, 2],
        ],
      ),
    });

    await expect(
      getTxTargetEntryPointType(
        call(b => b.byPackageHash(PACKAGE)),
        node.client,
      ),
    ).resolves.toBeNull();
  });

  it('reads a Deploy that calls a package by hash like a V1 package call', async () => {
    const header = DeployHeader.default();
    header.account = SENDER;
    header.chainName = 'casper-test';
    const session = new ExecutableDeployItem();
    session.storedVersionedContractByHash = new StoredVersionedContractByHash(
      ContractHash.newContract(PACKAGE),
      'transfer',
      Args.fromMap({}),
    );
    const tx = Transaction.fromDeploy(
      Deploy.makeDeploy(header, ExecutableDeployItem.standardPayment('100000000'), session),
    );
    const node = fakeNode(TWO_VERSIONS);

    await expect(getTxTargetEntryPointType(tx, node.client)).resolves.toBe(EntryPointType.Caller);
  });

  it('resolves a contract name under the initiator account', async () => {
    const node = fakeNode({
      [at(SENDER_ACCOUNT, ['my_contract'])]: contract([['transfer', 'Caller']]),
    });

    await expect(
      getTxTargetEntryPointType(
        call(b => b.byName('my_contract')),
        node.client,
      ),
    ).resolves.toBe(EntryPointType.Caller);
    expect(node.queries).toEqual([at(SENDER_ACCOUNT, ['my_contract'])]);
  });

  it('resolves a package name under the initiator account', async () => {
    const node = fakeNode({
      ...TWO_VERSIONS,
      [at(SENDER_ACCOUNT, ['my_pkg'])]: TWO_VERSIONS[at(`hash-${PACKAGE}`)],
    });

    await expect(
      getTxTargetEntryPointType(
        call(b => b.byPackageName('my_pkg')),
        node.client,
      ),
    ).resolves.toBe(EntryPointType.Caller);
    expect(node.queries).toEqual([at(SENDER_ACCOUNT, ['my_pkg']), at(`hash-${C2}`)]);
  });

  it('gives null when the contract has no such entry point', async () => {
    const node = fakeNode({ [at(`hash-${C1}`)]: contract([['approve', 'Called']]) });

    await expect(
      getTxTargetEntryPointType(
        call(b => b.byHash(C1)),
        node.client,
      ),
    ).resolves.toBeNull();
  });

  it('gives null when the hash holds something other than a contract', async () => {
    const node = fakeNode({ [at(`hash-${C1}`)]: contractPackage([[1, C2]]) });

    await expect(
      getTxTargetEntryPointType(
        call(b => b.byHash(C1)),
        node.client,
      ),
    ).resolves.toBeNull();
  });

  it.each(UNREACHABLE)('throws when the node gives %s', async (_, error) => {
    await expect(
      getTxTargetEntryPointType(
        call(b => b.byHash(C1)),
        unreachableNode(error),
      ),
    ).rejects.toBe(error);
  });

  it('gives null when the node answers with an error', async () => {
    const node = fakeNode({});

    await expect(
      getTxTargetEntryPointType(
        call(b => b.byHash(C1)),
        node.client,
      ),
    ).resolves.toBeNull();
  });

  it.each([
    [
      'a native transfer',
      new NativeTransferBuilder()
        .from(SENDER)
        .target(SENDER)
        .amount('2500000000')
        .chainName('casper-test')
        .payment(100_000_000)
        .build(),
    ],
    [
      'session WASM',
      new SessionBuilder()
        .from(SENDER)
        .wasm(new Uint8Array([0, 97, 115, 109]))
        .runtimeArgs(Args.fromMap({}))
        .chainName('casper-test')
        .payment(1)
        .build(),
    ],
  ])('gives null without a query for %s', async (_, tx) => {
    const node = fakeNode({});

    await expect(getTxTargetEntryPointType(tx, node.client)).resolves.toBeNull();
    expect(node.queries).toEqual([]);
  });
});

const AE_PACKAGE = 'ae'.repeat(32);
const E1 = 'e1'.repeat(32);
const E2 = 'e2'.repeat(32);

const smartContract = (
  disabled: Array<[number, number]> = [],
  { locked = false }: { locked?: boolean } = {},
) => ({
  SmartContract: {
    versions: [
      [1, E1],
      [2, E2],
    ].map(([entityVersion, hash]) => ({
      entity_version_key: { protocol_version_major: 2, entity_version: entityVersion },
      entity_addr: `entity-contract-${hash}`,
    })),
    disabled_versions: disabled.map(([major, version]) => ({
      protocol_version_major: major,
      entity_version: version,
    })),
    groups: [],
    lock_status: locked ? 'Locked' : 'Unlocked',
  },
});

const addressableEntity = (
  entryPoints: Array<[string, string]>,
  namedKeys: Array<{ name: string; key: string }> = [],
) => ({
  entity: {
    protocol_version: '2.0.0',
    entity_kind: { SmartContract: 'VmCasperV1' },
    package_hash: `package-${AE_PACKAGE}`,
    byte_code_hash: 'byte-code-268566645e3916800ff6af31dab31a962be67afa1e0a65307be85cd56e7293e3',
    main_purse: 'uref-6622c6d858c8d6d081a82f4ec8c9aa506070337396ebd91f12b31d85d4fa1a01-007',
    associated_keys: [
      {
        account_hash:
          'account-hash-bc8473fd25203d80483d23a9107426dfb3a51c28cb9ea9d4d923a795b9245b82',
        weight: 1,
      },
    ],
    action_thresholds: { deployment: 1, upgrade_management: 1, key_management: 1 },
  },
  named_keys: namedKeys,
  entry_points: entryPoints.map(([name, type]) => ({
    V1CasperVm: {
      name,
      args: [],
      ret: 'Unit',
      access: 'Public',
      entry_point_type: type,
      entry_point_payment: 'Caller',
    },
  })),
  bytecode: null,
});

const ENTITY_VERSIONS = {
  [at(`package-${AE_PACKAGE}`)]: smartContract(),
  [entityAt(E1)]: addressableEntity([['transfer', 'Called']]),
  [entityAt(E2)]: addressableEntity([['transfer', 'Caller']]),
};

describe('addressable entity format', () => {
  it('reads the highest version of a SmartContract package from its entity', async () => {
    const node = fakeNode(ENTITY_VERSIONS);

    await expect(resolvePackageEntryPoint(AE_PACKAGE, 'transfer', node.client)).resolves.toEqual({
      entryPointType: EntryPointType.Caller,
      contractVersion: 2,
      protocolVersionMajor: 2,
      versionOnlyPinIsBound: true,
    });
    expect(node.queries).toEqual([
      at(`hash-${AE_PACKAGE}`),
      at(`package-${AE_PACKAGE}`),
      entityAt(E2),
    ]);
  });

  it('skips a disabled latest version', async () => {
    const node = fakeNode({
      ...ENTITY_VERSIONS,
      [at(`package-${AE_PACKAGE}`)]: smartContract([[2, 2]]),
    });

    await expect(resolvePackageEntryPoint(AE_PACKAGE, 'transfer', node.client)).resolves.toEqual({
      entryPointType: EntryPointType.Called,
      contractVersion: 1,
      protocolVersionMajor: 2,
      versionOnlyPinIsBound: true,
    });
  });

  it('gives null when the entity has no such entry point', async () => {
    const node = fakeNode({
      ...ENTITY_VERSIONS,
      [entityAt(E2)]: addressableEntity([['approve', 'Called']]),
    });

    await expect(resolvePackageEntryPoint(AE_PACKAGE, 'transfer', node.client)).resolves.toBeNull();
  });

  it('reports a call pinned to an older version as not latest', async () => {
    const node = fakeNode(ENTITY_VERSIONS);

    await expect(
      resolveTxTargetEntryPoint(
        call(b => b.byPackageHash(AE_PACKAGE, 1, 2)),
        node.client,
      ),
    ).resolves.toEqual({
      entryPointType: EntryPointType.Called,
      packageVersion: { contractVersion: 1, protocolVersionMajor: 2, isLatest: false },
      upgradable: false,
    });
  });

  it('reads a Deploy that calls the package by hash', async () => {
    const header = DeployHeader.default();
    header.account = SENDER;
    header.chainName = 'casper-test';
    const session = new ExecutableDeployItem();
    session.storedVersionedContractByHash = new StoredVersionedContractByHash(
      ContractHash.newContract(AE_PACKAGE),
      'transfer',
      Args.fromMap({}),
    );
    const tx = Transaction.fromDeploy(
      Deploy.makeDeploy(header, ExecutableDeployItem.standardPayment('100000000'), session),
    );

    await expect(getTxTargetEntryPointType(tx, fakeNode(ENTITY_VERSIONS).client)).resolves.toBe(
      EntryPointType.Caller,
    );
  });

  it('reads an entity hash target', async () => {
    const node = fakeNode(ENTITY_VERSIONS);

    await expect(
      resolveTxTargetEntryPoint(
        call(b => b.byHash(E1)),
        node.client,
      ),
    ).resolves.toEqual({
      entryPointType: EntryPointType.Called,
      packageVersion: null,
      upgradable: false,
    });
  });
});

describe('resolvePackageEntryPoint', () => {
  it('reads the highest version of a package', async () => {
    const node = fakeNode(TWO_VERSIONS);

    await expect(resolvePackageEntryPoint(PACKAGE, 'transfer', node.client)).resolves.toEqual({
      entryPointType: EntryPointType.Caller,
      contractVersion: 2,
      protocolVersionMajor: 2,
      versionOnlyPinIsBound: true,
    });
  });

  it('skips a disabled latest version', async () => {
    const node = fakeNode({
      ...TWO_VERSIONS,
      [at(`hash-${PACKAGE}`)]: contractPackage(
        [
          [1, C1],
          [2, C2],
        ],
        [[2, 2]],
      ),
    });

    await expect(resolvePackageEntryPoint(PACKAGE, 'transfer', node.client)).resolves.toEqual({
      entryPointType: EntryPointType.Called,
      contractVersion: 1,
      protocolVersionMajor: 2,
      versionOnlyPinIsBound: true,
    });
  });

  it('gives null when the entry point is missing', async () => {
    const node = fakeNode({
      ...TWO_VERSIONS,
      [at(`hash-${C2}`)]: contract([['approve', 'Called']]),
    });

    await expect(resolvePackageEntryPoint(PACKAGE, 'transfer', node.client)).resolves.toBeNull();
  });

  it.each(UNREACHABLE)('throws when the node gives %s', async (_, error) => {
    await expect(
      resolvePackageEntryPoint(PACKAGE, 'transfer', unreachableNode(error)),
    ).rejects.toBe(error);
  });

  it('gives null when the node answers with an error', async () => {
    await expect(
      resolvePackageEntryPoint(PACKAGE, 'transfer', fakeNode({}).client),
    ).resolves.toBeNull();
  });
});

describe('resolveTxTargetEntryPoint', () => {
  it('reports an unpinned package call as the latest version', async () => {
    const node = fakeNode(TWO_VERSIONS);

    await expect(
      resolveTxTargetEntryPoint(
        call(b => b.byPackageHash(PACKAGE)),
        node.client,
      ),
    ).resolves.toEqual({
      entryPointType: EntryPointType.Caller,
      packageVersion: { contractVersion: 2, protocolVersionMajor: 2, isLatest: true },
      upgradable: true,
    });
  });

  it('reports a call pinned to the latest version as latest', async () => {
    const node = fakeNode(TWO_VERSIONS);
    const result = await resolveTxTargetEntryPoint(
      call(b => b.byPackageHash(PACKAGE, 2, 2)),
      node.client,
    );

    expect(result?.packageVersion?.isLatest).toBe(true);
  });

  it('reports a call pinned to an older version as not latest', async () => {
    const node = fakeNode(TWO_VERSIONS);

    await expect(
      resolveTxTargetEntryPoint(
        call(b => b.byPackageHash(PACKAGE, 1)),
        node.client,
      ),
    ).resolves.toEqual({
      entryPointType: EntryPointType.Called,
      packageVersion: { contractVersion: 1, protocolVersionMajor: 2, isLatest: false },
      upgradable: false,
    });
  });

  it('gives a null package version for a contract hash target', async () => {
    const node = fakeNode(TWO_VERSIONS);

    await expect(
      resolveTxTargetEntryPoint(
        call(b => b.byHash(C1)),
        node.client,
      ),
    ).resolves.toEqual({
      entryPointType: EntryPointType.Called,
      packageVersion: null,
      upgradable: false,
    });
  });

  it.each(UNREACHABLE)('throws when the node gives %s', async (_, error) => {
    await expect(
      resolveTxTargetEntryPoint(
        call(b => b.byPackageHash(PACKAGE)),
        unreachableNode(error),
      ),
    ).rejects.toBe(error);
  });

  it('gives null when the target cannot be read', async () => {
    await expect(
      resolveTxTargetEntryPoint(
        call(b => b.byHash(C1)),
        fakeNode({}).client,
      ),
    ).resolves.toBeNull();
  });
});

describe('contract entry point cache', () => {
  const freshCache = () => createContractEntryPointCaches()('testnet');

  it('reads a version once and then only the package', async () => {
    const node = fakeNode(TWO_VERSIONS);
    const cache = freshCache();

    await resolvePackageEntryPoint(PACKAGE, 'transfer', node.client, cache);
    node.queries.length = 0;

    await expect(
      resolvePackageEntryPoint(PACKAGE, 'transfer', node.client, cache),
    ).resolves.toEqual({
      entryPointType: EntryPointType.Caller,
      contractVersion: 2,
      protocolVersionMajor: 2,
      versionOnlyPinIsBound: true,
    });
    expect(node.queries).toEqual([at(`hash-${PACKAGE}`)]);
  });

  it('reads the new version when the package gains one', async () => {
    const state: Record<string, unknown> = {
      [at(`hash-${PACKAGE}`)]: contractPackage([[1, C1]]),
      [at(`hash-${C1}`)]: contract([['transfer', 'Called']]),
      [at(`hash-${C2}`)]: contract([['transfer', 'Caller']]),
    };
    const node = fakeNode(state);
    const cache = freshCache();

    await expect(
      resolvePackageEntryPoint(PACKAGE, 'transfer', node.client, cache),
    ).resolves.toMatchObject({ entryPointType: EntryPointType.Called, contractVersion: 1 });
    state[at(`hash-${PACKAGE}`)] = contractPackage([
      [1, C1],
      [2, C2],
    ]);

    await expect(
      resolvePackageEntryPoint(PACKAGE, 'transfer', node.client, cache),
    ).resolves.toMatchObject({ entryPointType: EntryPointType.Caller, contractVersion: 2 });
  });

  it('does not remember a version it could not read', async () => {
    const state: Record<string, unknown> = { [at(`hash-${PACKAGE}`)]: contractPackage([[1, C1]]) };
    const node = fakeNode(state);
    const cache = freshCache();

    await expect(
      resolvePackageEntryPoint(PACKAGE, 'transfer', node.client, cache),
    ).resolves.toBeNull();
    state[at(`hash-${C1}`)] = contract([['transfer', 'Called']]);

    await expect(
      resolvePackageEntryPoint(PACKAGE, 'transfer', node.client, cache),
    ).resolves.toMatchObject({ entryPointType: EntryPointType.Called });
  });

  it('reads an entity once', async () => {
    const node = fakeNode(ENTITY_VERSIONS);
    const cache = freshCache();

    await resolvePackageEntryPoint(AE_PACKAGE, 'transfer', node.client, cache);
    node.queries.length = 0;

    await expect(
      resolvePackageEntryPoint(AE_PACKAGE, 'transfer', node.client, cache),
    ).resolves.toMatchObject({ entryPointType: EntryPointType.Caller });
    expect(node.queries).toEqual([at(`hash-${AE_PACKAGE}`), at(`package-${AE_PACKAGE}`)]);
  });

  it('answers a contract hash target from the cache without a query', async () => {
    const node = fakeNode(TWO_VERSIONS);
    const cache = freshCache();
    const tx = call(b => b.byHash(C1));

    await resolveTxTargetEntryPoint(tx, node.client, cache);
    node.queries.length = 0;

    await expect(resolveTxTargetEntryPoint(tx, node.client, cache)).resolves.toEqual({
      entryPointType: EntryPointType.Called,
      packageVersion: null,
      upgradable: false,
    });
    expect(node.queries).toEqual([]);
  });

  it('keeps one cache per network', () => {
    const caches = createContractEntryPointCaches();

    expect(caches('testnet')).toBe(caches('testnet'));
    expect(caches('testnet')).not.toBe(caches('mainnet'));
  });
});

const PKG = at(`hash-${PACKAGE}`);
const state = (
  versions: Array<[number, string] | [number, string, number]>,
  disabled: Array<[number, number]> = [],
  opts: { locked?: boolean } = {},
  types: Record<string, string> = {},
) => ({
  [PKG]: contractPackage(versions, disabled, opts),
  [at(`hash-${C1}`)]: contract([['transfer', types[C1] ?? 'Called']]),
  [at(`hash-${C2}`)]: contract([['transfer', types[C2] ?? 'Called']]),
  [at(`hash-${C3}`)]: contract([['transfer', types[C3] ?? 'Caller']]),
  [at(`hash-${C4}`)]: contract([['transfer', types[C4] ?? 'Called']]),
});

const resolve = (node: ReturnType<typeof fakeNode>, log?: ILogger) =>
  resolvePackageEntryPoint(PACKAGE, 'transfer', node.client, undefined, log);

describe('resolvePackageEntryPoint: versionOnlyPinIsBound', () => {
  it('is bound for a unique number in the current major', async () => {
    const node = fakeNode(
      state([
        [1, C1],
        [2, C2],
      ]),
    );

    await expect(resolve(node)).resolves.toEqual({
      entryPointType: EntryPointType.Called,
      contractVersion: 2,
      protocolVersionMajor: 2,
      versionOnlyPinIsBound: true,
    });
  });

  it('is not bound when an older major has the same number', async () => {
    const node = fakeNode(
      state([
        [3, C3, 1],
        [3, C4, 2],
      ]),
    );

    await expect(resolve(node)).resolves.toEqual({
      entryPointType: EntryPointType.Called,
      contractVersion: 3,
      protocolVersionMajor: 2,
      versionOnlyPinIsBound: false,
    });
  });

  it('counts a disabled collision', async () => {
    const node = fakeNode(
      state(
        [
          [3, C3, 1],
          [3, C4, 2],
        ],
        [[1, 3]],
      ),
    );

    await expect(resolve(node)).resolves.toMatchObject({ versionOnlyPinIsBound: false });
  });

  it('is not bound when the picked major is below the current one', async () => {
    const node = fakeNode(
      state([
        [1, C1, 1],
        [2, C2, 1],
      ]),
    );

    await expect(resolve(node)).resolves.toEqual({
      entryPointType: EntryPointType.Called,
      contractVersion: 2,
      protocolVersionMajor: 1,
      versionOnlyPinIsBound: false,
    });
  });

  it('is bound in the same case on a 1.x network', async () => {
    const node = fakeNode(
      state([
        [1, C1, 1],
        [2, C2, 1],
      ]),
      { status: { protocolVersion: '1.5.8' } },
    );

    await expect(resolve(node)).resolves.toMatchObject({ versionOnlyPinIsBound: true });
  });

  it('is bound for a locked package without reading the status', async () => {
    const node = fakeNode(
      state(
        [
          [3, C3, 1],
          [3, C4, 2],
        ],
        [],
        { locked: true },
      ),
    );

    await expect(resolve(node)).resolves.toMatchObject({ versionOnlyPinIsBound: true });
    expect(node.statusReads).toEqual([]);
  });

  it('is not bound when the status announces a higher major', async () => {
    const node = fakeNode(
      state([
        [1, C1],
        [2, C2],
      ]),
      { status: { nextUpgrade: '3.0.0' } },
    );

    await expect(resolve(node)).resolves.toMatchObject({ versionOnlyPinIsBound: false });
  });

  it('is not bound when the status answers with a JSON-RPC error', async () => {
    const node = fakeNode(state([[1, C1]]), {
      status: { error: new HttpError(-32000, new Error('x')) },
    });

    await expect(resolve(node)).resolves.toMatchObject({ versionOnlyPinIsBound: false });
  });

  it.each(UNREACHABLE)('rejects when the status read gives %s', async (_, error) => {
    const node = fakeNode(state([[1, C1]]), { status: { error } });

    await expect(resolve(node)).rejects.toBe(error);
  });
});

describe('version picking across majors', () => {
  it('prefers the higher major over the higher version', async () => {
    const node = fakeNode(
      state(
        [
          [3, C1, 1],
          [1, C2, 2],
        ],
        [],
        {},
        { [C1]: 'Called', [C2]: 'Caller' },
      ),
    );

    await expect(resolve(node)).resolves.toMatchObject({
      entryPointType: EntryPointType.Caller,
      contractVersion: 1,
      protocolVersionMajor: 2,
    });
  });

  it('matches a disabled pair on the major as well', async () => {
    const node = fakeNode(
      state(
        [
          [1, C1, 1],
          [1, C2, 2],
        ],
        [[1, 1]],
      ),
    );

    await expect(resolve(node)).resolves.toMatchObject({
      contractVersion: 1,
      protocolVersionMajor: 2,
    });
  });

  it('falls back to the older major when the latest is disabled', async () => {
    const node = fakeNode(
      state(
        [
          [1, C1, 1],
          [2, C2, 2],
        ],
        [[2, 2]],
      ),
    );

    await expect(resolve(node)).resolves.toMatchObject({
      entryPointType: EntryPointType.Called,
      contractVersion: 1,
      protocolVersionMajor: 1,
    });
  });

  it('compares the major when deciding isLatest', async () => {
    const node = fakeNode(
      state([
        [2, C1, 1],
        [2, C2, 2],
      ]),
    );
    const result = await resolveTxTargetEntryPoint(
      call(b => b.byPackageHash(PACKAGE, 2, 1)),
      node.client,
    );

    expect(result?.packageVersion).toEqual({
      contractVersion: 2,
      protocolVersionMajor: 1,
      isLatest: false,
    });
  });
});

describe('resolveTxTargetEntryPoint: upgradable', () => {
  const unique = state([
    [1, C1],
    [2, C2],
  ]);
  const colliding = state([
    [3, C3, 1],
    [3, C4, 2],
  ]);
  const upgradable = async (
    tx: Transaction,
    st: Record<string, unknown>,
    opts?: Parameters<typeof fakeNode>[1],
  ) => (await resolveTxTargetEntryPoint(tx, fakeNode(st, opts).client))?.upgradable;

  it.each([
    ['byHash', call(b => b.byHash(C1)), unique],
    [
      'byName',
      call(b => b.byName('my_contract')),
      { [at(SENDER_ACCOUNT, ['my_contract'])]: contract([['transfer', 'Called']]) },
    ],
    ['a package with version and major', call(b => b.byPackageHash(PACKAGE, 2, 2)), unique],
    [
      'a locked package without a version',
      call(b => b.byPackageHash(PACKAGE)),
      state([[1, C1]], [], { locked: true }),
    ],
    ['a package version that stays bound', call(b => b.byPackageHash(PACKAGE, 2)), unique],
  ])('is false for %s', async (_, tx, st) => {
    await expect(upgradable(tx, st)).resolves.toBe(false);
  });

  it.each([
    ['a package without a version', call(b => b.byPackageHash(PACKAGE)), unique, undefined],
    [
      'a version that collides across majors',
      call(b => b.byPackageHash(PACKAGE, 3)),
      colliding,
      undefined,
    ],
    [
      'a package with a major but no version',
      call(b => b.byPackageHash(PACKAGE, undefined, 2)),
      unique,
      undefined,
    ],
    [
      'a version-only pin when the status answers with a JSON-RPC error',
      call(b => b.byPackageHash(PACKAGE, 2)),
      unique,
      { status: { error: new HttpError(-32000, new Error('x')) } },
    ],
    [
      'a package name without a version',
      call(b => b.byPackageName('my_pkg')),
      { ...unique, [at(SENDER_ACCOUNT, ['my_pkg'])]: unique[PKG] },
      undefined,
    ],
  ] as Array<[string, Transaction, Record<string, unknown>, Parameters<typeof fakeNode>[1]]>)(
    'is true for %s',
    async (_, tx, st, opts) => {
      await expect(upgradable(tx, st, opts)).resolves.toBe(true);
    },
  );

  it('is false for a locked package with a major but no version', async () => {
    await expect(
      upgradable(
        call(b => b.byPackageHash(PACKAGE, undefined, 2)),
        state([[1, C1]], [], { locked: true }),
      ),
    ).resolves.toBe(false);
  });

  it.each(UNREACHABLE)(
    'rejects a version-only pin when the status read gives %s',
    async (_, error) => {
      await expect(
        resolveTxTargetEntryPoint(
          call(b => b.byPackageHash(PACKAGE, 2)),
          fakeNode(unique, { status: { error } }).client,
        ),
      ).rejects.toBe(error);
    },
  );
});

describe('error classification', () => {
  const ENTITY_PACKAGE = {
    [at(`package-${AE_PACKAGE}`)]: smartContract(),
    [entityAt(E1)]: addressableEntity([['transfer', 'Called']]),
    [entityAt(E2)]: addressableEntity([['transfer', 'Caller']]),
  };

  it.each(UNREACHABLE)('rejects both resolvers when the entity read gives %s', async (_, error) => {
    const node = () => fakeNode(ENTITY_PACKAGE, { entityError: error });

    await expect(resolvePackageEntryPoint(AE_PACKAGE, 'transfer', node().client)).rejects.toBe(
      error,
    );
    await expect(
      resolveTxTargetEntryPoint(
        call(b => b.byPackageHash(AE_PACKAGE)),
        node().client,
      ),
    ).rejects.toBe(error);
  });

  it('reports an unexpected exception and gives null', async () => {
    const node = fakeNode({ [at(`package-${PACKAGE}`)]: { SmartContract: { versions: null } } });
    const log = { reportError: jest.fn() } as unknown as ILogger;

    await expect(resolve(node, log)).resolves.toBeNull();
    expect(log.reportError).toHaveBeenCalledTimes(1);
    expect(log.reportError).toHaveBeenCalledWith(expect.any(TypeError), expect.any(String));
  });

  it('does not report a JSON-RPC error that means the key is absent', async () => {
    const log = { reportError: jest.fn() } as unknown as ILogger;

    await expect(
      resolvePackageEntryPoint(PACKAGE, 'transfer', fakeNode({}).client, undefined, log),
    ).resolves.toBeNull();
    expect(log.reportError).not.toHaveBeenCalled();
  });

  it.each([
    ['NodeRequestFailed', -32018],
    ['QueryFailedToExecute', -32004],
    ['FunctionIsDisabled', -32019],
  ])('reports a %s JSON-RPC error and gives null', async (_, code) => {
    const error = new HttpError(code, new Error('node failure'));
    const log = { reportError: jest.fn() } as unknown as ILogger;

    await expect(resolve(fakeNode({}, { failFirst: error }), log)).resolves.toBeNull();
    expect(log.reportError).toHaveBeenCalledWith(error, expect.stringContaining(String(code)));
  });

  it.each([
    ['a dropped body read', new TypeError('terminated')],
    ['an aborted body read', Object.assign(new Error('aborted'), { name: 'AbortError' })],
  ])('rejects both resolvers when the node gives %s', async (_, error) => {
    await expect(resolve(fakeNode(state([[1, C1]]), { failFirst: error }))).rejects.toBe(error);
    await expect(
      resolveTxTargetEntryPoint(
        call(b => b.byPackageHash(PACKAGE)),
        fakeNode(state([[1, C1]]), { failFirst: error }).client,
      ),
    ).rejects.toBe(error);
  });

  it('rejects when the status read gives a dropped body read', async () => {
    const error = new TypeError('terminated');

    await expect(resolve(fakeNode(state([[1, C1]]), { status: { error } }))).rejects.toBe(error);
  });
});

describe('disabled versions in the object form', () => {
  const objectForm = (disabled: Array<[number, number]>) => {
    const pkg = contractPackage([
      [1, C1],
      [3, C2],
    ]);
    (pkg.ContractPackage as any).disabled_versions = disabled.map(([major, version]) => ({
      protocol_version_major: major,
      contract_version: version,
    }));
    return pkg;
  };

  it('skips a disabled latest version', async () => {
    const node = fakeNode({ ...TWO_VERSIONS, [at(`hash-${PACKAGE}`)]: objectForm([[2, 3]]) });

    await expect(resolvePackageEntryPoint(PACKAGE, 'transfer', node.client)).resolves.toEqual({
      entryPointType: EntryPointType.Called,
      contractVersion: 1,
      protocolVersionMajor: 2,
      versionOnlyPinIsBound: true,
    });
  });

  it('skips a disabled latest version of a package called by name', async () => {
    const node = fakeNode({
      ...TWO_VERSIONS,
      [at(SENDER_ACCOUNT, ['my_pkg'])]: objectForm([[2, 3]]),
    });

    await expect(
      getTxTargetEntryPointType(
        call(b => b.byPackageName('my_pkg')),
        node.client,
      ),
    ).resolves.toBe(EntryPointType.Called);
  });
});

describe('getEntryPointAuthorityReason', () => {
  it.each([
    ['Called', EntryPointType.Called, null],
    ['Factory', EntryPointType.Factory, null],
    ['Contract', EntryPointType.Contract, null],
    ['Caller', EntryPointType.Caller, 'callerEntryPoint'],
    ['Session', EntryPointType.Session, 'callerEntryPoint'],
    ['an unknown value', 'Foo' as EntryPointType, 'unverifiedEntryPoint'],
    ['null', null, 'unverifiedEntryPoint'],
    ['undefined', undefined, 'unverifiedEntryPoint'],
  ])('maps %s', (_, type, expected) => {
    expect(getEntryPointAuthorityReason(type)).toBe(expected);
  });
});

describe('readCep18Decimals', () => {
  const DECIMALS_UREF = 'uref-14ce391a6909da5e137031207a5875929f36f23ffd8d4cf60aec0c4914c0cb7c-007';
  const OTHER_UREF = 'uref-24ce391a6909da5e137031207a5875929f36f23ffd8d4cf60aec0c4914c0cb7c-007';
  const DECIMALS_KEY = { name: 'decimals', key: DECIMALS_UREF };
  const u8 = (value: number) => ({
    CLValue: { cl_type: 'U8', bytes: value.toString(16).padStart(2, '0'), parsed: value },
  });
  const tokenState = (c2Keys: Array<{ name: string; key: string }> = [DECIMALS_KEY]) => ({
    [at(`hash-${PACKAGE}`)]: contractPackage([
      [1, C1],
      [2, C2],
    ]),
    [at(`hash-${C1}`)]: contract([], [{ name: 'decimals', key: OTHER_UREF }]),
    [at(`hash-${C2}`)]: contract([], c2Keys),
    [at(DECIMALS_UREF)]: u8(9),
    [at(OTHER_UREF)]: u8(6),
  });
  const newLog = () => ({ reportError: jest.fn() }) as unknown as ILogger;

  it('reads the highest version', async () => {
    const node = fakeNode(tokenState());

    await expect(readCep18Decimals(PACKAGE, null, node.client)).resolves.toBe(9);
    expect(node.queries).toEqual([at(`hash-${PACKAGE}`), at(`hash-${C2}`), at(DECIMALS_UREF)]);
  });

  it('reads a pinned older version', async () => {
    const node = fakeNode(tokenState());
    const version = { contractVersion: 1, protocolVersionMajor: 2 };

    await expect(readCep18Decimals(PACKAGE, version, node.client)).resolves.toBe(6);
  });

  it('gives null for a pinned disabled version', async () => {
    const node = fakeNode({
      ...tokenState(),
      [at(`hash-${PACKAGE}`)]: contractPackage(
        [
          [1, C1],
          [2, C2],
        ],
        [[2, 2]],
      ),
    });
    const version = { contractVersion: 2, protocolVersionMajor: 2 };

    await expect(readCep18Decimals(PACKAGE, version, node.client)).resolves.toBeNull();
  });

  it('gives null for a pinned version the package does not have', async () => {
    const node = fakeNode(tokenState());
    const version = { contractVersion: 7, protocolVersionMajor: 2 };

    await expect(readCep18Decimals(PACKAGE, version, node.client)).resolves.toBeNull();
  });

  it('reads the decimals of an addressable entity', async () => {
    const node = fakeNode({
      [at(`package-${AE_PACKAGE}`)]: smartContract(),
      [entityAt(E1)]: addressableEntity([], [{ name: 'decimals', key: OTHER_UREF }]),
      [entityAt(E2)]: addressableEntity([], [DECIMALS_KEY]),
      [at(DECIMALS_UREF)]: u8(18),
      [at(OTHER_UREF)]: u8(6),
    });

    await expect(readCep18Decimals(AE_PACKAGE, null, node.client)).resolves.toBe(18);
  });

  it('gives null without a decimals named key', async () => {
    const node = fakeNode(tokenState([{ name: 'name', key: OTHER_UREF }]));

    await expect(readCep18Decimals(PACKAGE, null, node.client)).resolves.toBeNull();
  });

  it('gives null when the value is not a U8', async () => {
    const node = fakeNode({
      ...tokenState(),
      [at(DECIMALS_UREF)]: { CLValue: { cl_type: 'U32', bytes: '09000000', parsed: 9 } },
    });

    await expect(readCep18Decimals(PACKAGE, null, node.client)).resolves.toBeNull();
  });

  it('gives null without logging when the URef is absent', async () => {
    const rest: Record<string, unknown> = tokenState();
    delete rest[at(DECIMALS_UREF)];
    const log = newLog();

    await expect(
      readCep18Decimals(PACKAGE, null, fakeNode(rest).client, undefined, log),
    ).resolves.toBeNull();
    expect(log.reportError).not.toHaveBeenCalled();
  });

  it('gives null when the package is absent', async () => {
    await expect(readCep18Decimals(PACKAGE, null, fakeNode({}).client)).resolves.toBeNull();
  });

  it('rejects when the URef read is lost in transit, and does not cache', async () => {
    const error = new Error(`${ErrProcessHttpRequest.message}, details: fetch failed`);
    const cache = createCep18DecimalsCaches()('testnet');

    await expect(
      readCep18Decimals(
        PACKAGE,
        null,
        fakeNode(tokenState(), { failOn: { [DECIMALS_UREF]: error } }).client,
        cache,
      ),
    ).rejects.toBe(error);
    expect(cache.size).toBe(0);
  });

  it('rejects when the package read gives an HTTP 503, and does not cache', async () => {
    const error = new HttpError(503, new Error('Service Unavailable'));
    const cache = createCep18DecimalsCaches()('testnet');

    await expect(readCep18Decimals(PACKAGE, null, unreachableNode(error), cache)).rejects.toBe(
      error,
    );
    expect(cache.size).toBe(0);
  });

  it('reports an unexpected exception once and gives null', async () => {
    const node = fakeNode({ [at(`package-${PACKAGE}`)]: { SmartContract: { versions: null } } });
    const log = newLog();

    await expect(readCep18Decimals(PACKAGE, null, node.client, undefined, log)).resolves.toBeNull();
    expect(log.reportError).toHaveBeenCalledTimes(1);
  });

  it('reads only the package again on a cache hit', async () => {
    const node = fakeNode(tokenState());
    const cache = createCep18DecimalsCaches()('testnet');

    await readCep18Decimals(PACKAGE, null, node.client, cache);
    node.queries.length = 0;

    await expect(readCep18Decimals(PACKAGE, null, node.client, cache)).resolves.toBe(9);
    expect(node.queries).toEqual([at(`hash-${PACKAGE}`)]);
  });

  it('keeps a cache per network', async () => {
    const node = fakeNode(tokenState());
    const caches = createCep18DecimalsCaches();

    await readCep18Decimals(PACKAGE, null, node.client, caches('testnet'));
    node.queries.length = 0;

    await expect(readCep18Decimals(PACKAGE, null, node.client, caches('mainnet'))).resolves.toBe(9);
    expect(node.queries).toEqual([at(`hash-${PACKAGE}`), at(`hash-${C2}`), at(DECIMALS_UREF)]);
  });

  it('does not cache a failed read', async () => {
    const cache = createCep18DecimalsCaches()('testnet');

    await expect(
      readCep18Decimals(PACKAGE, null, fakeNode(tokenState([])).client, cache),
    ).resolves.toBeNull();
    await expect(
      readCep18Decimals(PACKAGE, null, fakeNode(tokenState()).client, cache),
    ).resolves.toBe(9);
  });

  it('caches per contract version, so another version of the package is read afresh', async () => {
    const node = fakeNode(tokenState());
    const cache = createCep18DecimalsCaches()('testnet');
    const version = { contractVersion: 1, protocolVersionMajor: 2 };

    await expect(readCep18Decimals(PACKAGE, null, node.client, cache)).resolves.toBe(9);
    await expect(readCep18Decimals(PACKAGE, version, node.client, cache)).resolves.toBe(6);
  });

  it('rejects when the entity read is lost in transit, and does not cache', async () => {
    const error = new Error(`${ErrProcessHttpRequest.message}, details: fetch failed`);
    const cache = createCep18DecimalsCaches()('testnet');
    const node = fakeNode(
      {
        [at(`package-${AE_PACKAGE}`)]: smartContract(),
        [entityAt(E2)]: addressableEntity([], [DECIMALS_KEY]),
        [at(DECIMALS_UREF)]: u8(18),
      },
      { entityError: error },
    );

    await expect(readCep18Decimals(AE_PACKAGE, null, node.client, cache)).rejects.toBe(error);
    expect(cache.size).toBe(0);
  });

  it('reports a failed read as a decimals read of its package', async () => {
    const log = newLog();
    const node = fakeNode(tokenState(), {
      failOn: { [DECIMALS_UREF]: new HttpError(-32000, new Error('x')) },
    });

    await expect(readCep18Decimals(PACKAGE, null, node.client, undefined, log)).resolves.toBeNull();
    expect(log.reportError).toHaveBeenCalledTimes(1);
    expect(log.reportError).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringMatching(new RegExp(`decimals.*${PACKAGE}`)),
    );
  });

  it('reports an unexpected exception as a decimals read of its package', async () => {
    const node = fakeNode({ [at(`package-${PACKAGE}`)]: { SmartContract: { versions: null } } });
    const log = newLog();

    await readCep18Decimals(PACKAGE, null, node.client, undefined, log);

    expect(log.reportError).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringMatching(new RegExp(`decimals.*${PACKAGE}`)),
    );
  });
});
