import {
  AuctionManagerContractHashMap,
  CLValue,
  CLValueParser,
  Conversions,
  Deploy,
  ExecutableDeployItem,
  Transaction,
  TransactionEntryPointEnum,
} from 'casper-js-sdk';
import type { CasperNetworkName, TransactionV1 } from 'casper-js-sdk';
import Decimal from 'decimal.js';
import {
  FallbackDeployMismatchError,
  FallbackDeployMismatchField,
} from '../../domain/casperTransactions/errors';
import { isKeysEqual } from '../common';

const AUCTION_ENTRY_POINTS: Partial<Record<TransactionEntryPointEnum, string>> = {
  [TransactionEntryPointEnum.Delegate]: 'delegate',
  [TransactionEntryPointEnum.Undelegate]: 'undelegate',
  [TransactionEntryPointEnum.Redelegate]: 'redelegate',
};

const DEPLOY_ITEM_VARIANTS = [
  'moduleBytes',
  'storedContractByHash',
  'storedContractByName',
  'storedVersionedContractByHash',
  'storedVersionedContractByName',
  'transfer',
] as const;

type DeployItemVariant = (typeof DEPLOY_ITEM_VARIANTS)[number];

const soleVariant = (item: ExecutableDeployItem): DeployItemVariant | undefined => {
  const present = DEPLOY_ITEM_VARIANTS.filter(variant => item[variant] !== undefined);
  return present.length === 1 ? present[0] : undefined;
};

const hashesMatchBody = (origin: Deploy | TransactionV1): boolean => {
  try {
    return origin.validate();
  } catch {
    return false;
  }
};

const stripHashPrefix = (hash: string) => hash.replace(/^(hash-|contract-)/, '').toLowerCase();

const typedBytes = (value: CLValue) =>
  Conversions.encodeBase16(CLValueParser.toBytesWithType(value));

const argsByName = (args: Map<string, CLValue>): Map<string, string> => {
  const result = new Map<string, string>();

  args.forEach((value, name) => {
    if (name === 'id' && value.option?.isEmpty()) {
      return;
    }
    result.set(name, typedBytes(value));
  });

  return result;
};

/**
 * @throws {FallbackDeployMismatchError} when `fallback` is not the Deploy form of `transaction`.
 * A Deploy cannot pin a protocol major: the caller confirms the version-only pin is bound.
 */
export const assertFallbackEquivalent = (transaction: Transaction, fallback: Transaction): void => {
  const fail = (field: FallbackDeployMismatchField): never => {
    throw new FallbackDeployMismatchError(field);
  };

  const deploy: Deploy | undefined = fallback.getDeploy();

  if (!deploy) {
    return fail('kind');
  }

  if (!hashesMatchBody(deploy)) {
    fail('hash');
  }

  const transactionDeploy = transaction.getDeploy();

  if (transactionDeploy) {
    if (
      !hashesMatchBody(transactionDeploy) ||
      transactionDeploy.hash.toHex() !== deploy.hash.toHex()
    ) {
      fail('hash');
    }

    return;
  }

  const v1 = transaction.getTransactionV1();

  if (!v1 || !hashesMatchBody(v1)) {
    return fail('hash');
  }

  const { payload } = v1;
  const { header } = deploy;

  if (!isKeysEqual(payload.initiatorAddr.publicKey?.toHex(), header.account?.toHex())) {
    fail('initiator');
  }

  if (payload.chainName !== header.chainName) {
    fail('chainName');
  }

  if (payload.timestamp.toMilliseconds() !== header.timestamp.toMilliseconds()) {
    fail('timestamp');
  }

  if (payload.ttl.toMilliseconds() !== header.ttl.toMilliseconds()) {
    fail('ttl');
  }

  const { scheduling } = payload.fields;

  if (!scheduling.standard || scheduling.futureEra || scheduling.futureTimestamp) {
    fail('scheduling');
  }

  const limited = payload.pricingMode.paymentLimited;

  if (!limited || limited.gasPriceTolerance !== header.gasPrice) {
    fail('gasPrice');
  }

  const deployPayment = deploy.payment.getArgs()?.getByName('amount')?.toString();
  const standardDeployPayment =
    soleVariant(deploy.payment) === 'moduleBytes' &&
    deploy.payment.moduleBytes?.moduleBytes.length === 0;

  if (
    !limited?.standardPayment ||
    !standardDeployPayment ||
    deployPayment === undefined ||
    !new Decimal(limited.paymentAmount).eq(deployPayment)
  ) {
    fail('payment');
  }

  const { session } = deploy;
  const sessionVariant = soleVariant(session);
  const { native, stored } = payload.fields.target;
  const { type, customEntryPoint } = payload.fields.entryPoint;
  let deployEntryPoint: string | undefined;

  if (native) {
    const auctionEntryPoint = AUCTION_ENTRY_POINTS[type];

    if (type === TransactionEntryPointEnum.Transfer) {
      if (sessionVariant !== 'transfer') {
        fail('target');
      }

      deployEntryPoint = type;
    } else if (auctionEntryPoint) {
      const auctionHash = AuctionManagerContractHashMap[payload.chainName as CasperNetworkName];

      if (
        sessionVariant !== 'storedContractByHash' ||
        !session.storedContractByHash ||
        !auctionHash ||
        stripHashPrefix(session.storedContractByHash.hash.hash.toHex()) !==
          stripHashPrefix(auctionHash)
      ) {
        fail('target');
      }

      deployEntryPoint = session.storedContractByHash?.entryPoint;

      if (deployEntryPoint !== auctionEntryPoint) {
        fail('entryPoint');
      }
    } else {
      fail('target');
    }
  } else if (stored?.id.byPackageHash) {
    const { addr, version } = stored.id.byPackageHash;
    const versioned = session.storedVersionedContractByHash;

    if (
      stored.runtime?.toJSON() !== 'VmCasperV1' ||
      sessionVariant !== 'storedVersionedContractByHash' ||
      !versioned ||
      versioned.hash.hash.toHex().toLowerCase() !== addr.toHex().toLowerCase() ||
      (versioned.version ?? null) !== (version ?? null)
    ) {
      fail('target');
    }

    if (versioned?.entryPoint !== customEntryPoint) {
      fail('entryPoint');
    }
  } else {
    fail('target');
  }

  const transactionArgs = argsByName(payload.fields.args.args);
  const deployArgs = argsByName(session.getArgs().args);

  if (
    transactionArgs.size !== deployArgs.size ||
    [...transactionArgs].some(([name, bytes]) => deployArgs.get(name) !== bytes)
  ) {
    fail('args');
  }
};
