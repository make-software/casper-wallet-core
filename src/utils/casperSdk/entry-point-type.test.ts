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

import {
  createContractEntryPointCaches,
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

const contract = (entryPoints: Array<[string, string]>) => ({
  Contract: {
    contract_package_hash: `contract-package-${PACKAGE}`,
    contract_wasm_hash:
      'contract-wasm-514ccac4760dd89d6a83719e2163bc80c218266a9e4390c114cf73b23fcc5fc5',
    named_keys: [],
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

const contractPackage = (
  versions: Array<[number, string]>,
  disabled: Array<[number, number]> = [],
) => ({
  ContractPackage: {
    access_key: 'uref-ce6662b731a2b7dee0e7c70253d98a0bb7233b4b64172130bfee1b6c8dd2dfd2-007',
    versions: versions.map(([contractVersion, hash]) => ({
      protocol_version_major: 2,
      contract_version: contractVersion,
      contract_hash: `contract-${hash}`,
    })),
    disabled_versions: disabled,
    groups: [],
    lock_status: 'Unlocked',
  },
});

const at = (key: string, path: string[] = []) => `${key}|${path.join('/')}`;

const entityAt = (hex: string) => `entity|entity-contract-${hex}`;

const fakeNode = (state: Record<string, unknown>) => {
  const queries: string[] = [];
  const client = new RpcClient({
    processCall: async (req: RpcRequest) => {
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
  return { client, queries };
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

const smartContract = (disabled: Array<[number, number]> = []) => ({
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
    lock_status: 'Unlocked',
  },
});

const addressableEntity = (entryPoints: Array<[string, string]>) => ({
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
  named_keys: [],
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
    ).resolves.toEqual({ entryPointType: EntryPointType.Called, packageVersion: null });
  });
});

describe('resolvePackageEntryPoint', () => {
  it('reads the highest version of a package', async () => {
    const node = fakeNode(TWO_VERSIONS);

    await expect(resolvePackageEntryPoint(PACKAGE, 'transfer', node.client)).resolves.toEqual({
      entryPointType: EntryPointType.Caller,
      contractVersion: 2,
      protocolVersionMajor: 2,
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
    });
  });

  it('gives a null package version for a contract hash target', async () => {
    const node = fakeNode(TWO_VERSIONS);

    await expect(
      resolveTxTargetEntryPoint(
        call(b => b.byHash(C1)),
        node.client,
      ),
    ).resolves.toEqual({ entryPointType: EntryPointType.Called, packageVersion: null });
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
    });
    expect(node.queries).toEqual([]);
  });

  it('keeps one cache per network', () => {
    const caches = createContractEntryPointCaches();

    expect(caches('testnet')).toBe(caches('testnet'));
    expect(caches('testnet')).not.toBe(caches('mainnet'));
  });
});
