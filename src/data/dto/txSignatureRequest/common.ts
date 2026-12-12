import {
  Args,
  CLTypeByteArray,
  CLValue,
  Deploy,
  ExecutableDeployItem,
  Transaction,
  TransactionInvocationTarget,
  TypeID,
} from 'casper-js-sdk';
import { Maybe } from '../../../typings';
import {
  getBlockExplorerContractPackageUrl,
  isNotEmpty,
  isPublicKeyHash,
  isTxSignatureRequestAuctionAction,
  isTxSignatureRequestCasperMarketAction,
  isTxSignatureRequestCep18Action,
  isTxSignatureRequestNativeCsprAction,
  isTxSignatureRequestNftAction,
  isTxSignatureRequestUnknownContractAction,
  isTxSignatureRequestWasmProxyAction,
} from '../../../utils';
import { AccountKeyData } from './types';
import { IContractPackage, ITxSignatureRequest, ITxSignatureRequestArg } from '../../../domain';
import { getHashByType } from '../common';

export function getContractInfo(tx: Transaction, contractPackage: Maybe<IContractPackage>) {
  const contractPackageHash = tx.target.stored?.id?.byPackageHash?.addr?.toHex?.() ?? null;
  const contractPackageName = tx.target.stored?.id?.byPackageName?.name ?? null;
  const contractHash = tx.target.stored?.id?.byHash?.toHex?.() ?? null;
  const contractName = tx.target.stored?.id?.byName ?? null;
  const shownContractPackageHash =
    contractPackageHash ?? contractPackage?.contractPackageHash ?? null;
  const contractLink = getBlockExplorerContractPackageUrl(
    tx.chainName,
    shownContractPackageHash,
    contractHash,
  );

  return {
    contractPackageHash: shownContractPackageHash,
    contractHash,
    contractName: contractPackage?.name ?? contractPackageName ?? contractName ?? '',
    contractLink,
  };
}

export function getAccountKeyDataFromCLValue(clValue: CLValue | undefined): Maybe<AccountKeyData> {
  if (!(clValue?.type?.getTypeID() === TypeID.Key && clValue.key)) {
    return null;
  }

  const accountKey = clValue.key.account?.toHex();
  const hashKey = clValue.key.hash?.toHex();

  if (!(accountKey || hashKey)) {
    return null;
  }

  return {
    accountKey: accountKey ?? hashKey ?? '',
    keyType: hashKey ? 'contractHash' : 'accountHash',
  };
}

export function getNftTokensQuantity(
  tx: Transaction,
  excludedEntryPoints: string[],
): number | null {
  const entryPoint = tx.entryPoint.customEntryPoint ?? '';

  if (entryPoint && excludedEntryPoints.includes(entryPoint)) {
    return null;
  }

  const token_ids = tx.args.getByName('token_ids');
  const token_metas = tx.args.getByName('token_metas');
  const tokens = tx.args.getByName('tokens');

  if (
    token_ids?.type.getTypeID() === TypeID.List ||
    token_metas?.type.getTypeID() === TypeID.List ||
    tokens?.type.getTypeID() === TypeID.List
  ) {
    return (
      token_ids?.list?.elements?.length ??
      token_metas?.list?.elements?.length ??
      tokens?.list?.elements?.length ??
      null
    );
  }

  const token_meta_data = tx.args.getByName('token_meta_data');
  const token_id = tx.args.getByName('token_id');

  if (token_meta_data || token_id) {
    return 1;
  }

  return null;
}

export function getNftTokenIdsFromArguments(tx: Transaction) {
  const token_id = tx.args.getByName('token_id');
  const token_ids = tx.args.getByName('token_ids');
  const tokens = tx.args.getByName('tokens');

  const ids = [
    ...(token_ids?.list?.toJSON?.() ?? []),
    ...(tokens?.list?.toJSON?.() ?? []),
    ...(tokens?.map?.getData().map(entry => entry.inner1.toString()) ?? []),
    token_id?.ui64?.toString(),
  ].filter(isNotEmpty<string>);

  return [...new Set(ids)];
}

export function getCollectionHashFormArgs(tx: Transaction) {
  const collection = getAccountKeyDataFromCLValue(tx.args.getByName('collection'));

  return collection?.keyType === 'contractHash' ? collection.accountKey : '';
}

export function checkIsWasmProxyTx(tx: Transaction, isWasmProxyOnApi: boolean): boolean {
  const wasmProxyArgs = tx.args;

  const contract_package_hash = getWasmProxyContractPackageHash(wasmProxyArgs);
  const entry_point = wasmProxyArgs.getByName('entry_point');

  return Boolean(isWasmProxyOnApi && contract_package_hash && entry_point);
}

const normalisePackageHash = (value: CLValue) =>
  value
    .toString()
    .toLowerCase()
    .replace(/^(0x|hash-|package-|contract-package-)/, '');

const isPackageHashBytes = (value: CLValue) =>
  value.type instanceof CLTypeByteArray && value.type.size === 32;

/**
 * The proxy's target package from `contract_package_hash` or `package_hash`.
 * Returns null when neither is present, when both are present and differ, or when the one
 * returned is not a 32-byte `ByteArray`.
 */
export function getWasmProxyContractPackageHash(args: Args): Maybe<CLValue> {
  try {
    const contractPackageHash = args?.getByName('contract_package_hash');
    const packageHash = args?.getByName('package_hash');

    if (
      contractPackageHash &&
      packageHash &&
      normalisePackageHash(contractPackageHash) !== normalisePackageHash(packageHash)
    ) {
      return null;
    }

    const target = contractPackageHash ?? packageHash;

    return target && isPackageHashBytes(target) ? target : null;
  } catch {
    return null;
  }
}

export const getAccountHashesFromTxSignatureRequest = (
  signatureRequest: ITxSignatureRequest,
): string[] => {
  const hashes: Array<Maybe<string>> = [
    getHashByType(signatureRequest.signingKey, signatureRequest.signingKeyType),
    getHashByType(signatureRequest.senderKey, signatureRequest.senderKeyType),
    ...signatureRequest.signaturesCollected.map(d => getHashByType(d.publicKey, 'publicKey')),
  ];

  if (
    isTxSignatureRequestNativeCsprAction(signatureRequest.action) ||
    isTxSignatureRequestCep18Action(signatureRequest.action) ||
    isTxSignatureRequestNativeCsprAction(signatureRequest.action)
  ) {
    hashes.push(
      getHashByType(signatureRequest.action.recipientKey, signatureRequest.action.recipientKeyType),
    );
  }

  if (isTxSignatureRequestCep18Action(signatureRequest.action)) {
    const { ownerKey, ownerKeyType, args } = signatureRequest.action;

    if (ownerKey) {
      hashes.push(getHashByType(ownerKey, ownerKeyType));
    }

    const accountsData = findAccountLinksOnArgs(args);
    hashes.push(...accountsData.map(data => getHashByType(data.accountKey, data.keyType)));
  }

  if (isTxSignatureRequestNftAction(signatureRequest.action)) {
    const { recipientKey, recipientKeyType, ownerKey, ownerKeyType, args } =
      signatureRequest.action;

    hashes.push(getHashByType(recipientKey, recipientKeyType));

    if (ownerKey) {
      hashes.push(getHashByType(ownerKey, ownerKeyType));
    }

    const accountsData = findAccountLinksOnArgs(args);
    hashes.push(...accountsData.map(data => getHashByType(data.accountKey, data.keyType)));
  }

  if (isTxSignatureRequestAuctionAction(signatureRequest.action)) {
    const {
      fromValidator,
      fromValidatorKeyType,
      toValidator,
      toValidatorKeyType,
      args,
      reservations,
    } = signatureRequest.action;

    hashes.push(getHashByType(fromValidator, fromValidatorKeyType));
    hashes.push(getHashByType(toValidator, toValidatorKeyType));
    hashes.push(
      ...findAccountLinksOnArgs(args ?? {}).map(data =>
        getHashByType(data.accountKey, data.keyType),
      ),
    );

    for (const reservation of reservations ?? []) {
      if (reservation.delegatorKind === 'publicKey') {
        hashes.push(getHashByType(reservation.delegator, 'publicKey'));
      }

      hashes.push(getHashByType(reservation.validator, 'publicKey'));
    }
  }

  if (isTxSignatureRequestCasperMarketAction(signatureRequest.action)) {
    hashes.push(
      getHashByType(signatureRequest.action.offererHash, signatureRequest.action.offererHashType),
    );
  }

  if (isTxSignatureRequestUnknownContractAction(signatureRequest.action)) {
    const accountsData = findAccountLinksOnArgs(signatureRequest.action.args);
    hashes.push(...accountsData.map(data => getHashByType(data.accountKey, data.keyType)));
  }

  if (isTxSignatureRequestWasmProxyAction(signatureRequest.action)) {
    const accountsData = [
      ...findAccountLinksOnArgs(signatureRequest.action.args),
      ...findAccountLinksOnArgs(signatureRequest.action.proxyArgs),
    ];
    hashes.push(...accountsData.map(data => getHashByType(data.accountKey, data.keyType)));
  }

  return hashes.filter(isNotEmpty<string>);
};

function findAccountLinksOnArgs(argsMap: Record<string, ITxSignatureRequestArg>): AccountKeyData[] {
  const recursiveFind = (args: ITxSignatureRequestArg[]): Array<Maybe<string>> => {
    return args
      .map(arg => {
        if (typeof arg.value === 'string') {
          return arg.type === 'accountLink' ? [arg.value] : [null];
        } else if (Array.isArray(arg.value)) {
          return recursiveFind(arg.value);
        } else if (typeof arg.value === 'object') {
          return recursiveFind(Object.values(arg.value));
        }

        return [null];
      })
      .flat();
  };

  const hashes = recursiveFind(Object.values(argsMap)).filter(isNotEmpty<string>);
  const uniqueHashes = [...new Set(hashes)];

  return uniqueHashes.map<AccountKeyData>(hash => ({
    accountKey: hash,
    keyType: isPublicKeyHash(hash) ? 'publicKey' : 'accountHash',
  }));
}

/**
 * Whether a Deploy's session and payment and a stored target's invocation id each set exactly one
 * variant and the pricing mode sets at most one. The SDK reads a multi-variant item's JSON
 * differently from the bytes it hashes, so such a transaction cannot be shown.
 */
export function isUnambiguousTransaction(tx: Transaction): boolean {
  const { paymentLimited, fixed, prepaid } = tx.pricingMode;
  const deploy = tx.getDeploy();
  const storedId = tx.target.stored?.id;

  return (
    [paymentLimited, fixed, prepaid].filter(Boolean).length <= 1 &&
    (!storedId || isUnambiguousInvocationTarget(storedId)) &&
    (!deploy || isUnambiguousDeploy(deploy))
  );
}

function isUnambiguousInvocationTarget(id: TransactionInvocationTarget): boolean {
  const variants = [id.byHash, id.byName, id.byPackageHash, id.byPackageName];

  return variants.filter(variant => variant !== undefined && variant !== null).length === 1;
}

function isUnambiguousDeploy(deploy: Deploy): boolean {
  return hasOneVariant(deploy.session) && hasOneVariant(deploy.payment);
}

function hasOneVariant(item: ExecutableDeployItem): boolean {
  const variants = [
    item.moduleBytes,
    item.storedContractByHash,
    item.storedContractByName,
    item.storedVersionedContractByHash,
    item.storedVersionedContractByName,
    item.transfer,
  ];

  return variants.filter(Boolean).length === 1;
}
