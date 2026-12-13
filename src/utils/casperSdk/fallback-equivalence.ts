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
import type { CasperNetworkName } from 'casper-js-sdk';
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

const hashesMatchBody = (deploy: Deploy): boolean => {
  try {
    return deploy.validate();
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

/** @throws {FallbackDeployMismatchError} when `fallback` is not the Deploy form of `transaction`. */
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
    if (!hashesMatchBody(transactionDeploy) || transaction.hash.toHex() !== fallback.hash.toHex()) {
      fail('hash');
    }

    return;
  }

  if (!isKeysEqual(transaction.initiatorAddr.publicKey?.toHex(), deploy.header.account?.toHex())) {
    fail('initiator');
  }

  if (transaction.chainName !== deploy.header.chainName) {
    fail('chainName');
  }

  if (transaction.timestamp.toMilliseconds() !== fallback.timestamp.toMilliseconds()) {
    fail('timestamp');
  }

  if (transaction.ttl.toMilliseconds() !== fallback.ttl.toMilliseconds()) {
    fail('ttl');
  }

  const limited = transaction.pricingMode.paymentLimited;

  if (!limited || limited.gasPriceTolerance !== deploy.header.gasPrice) {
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
  const { native, stored } = transaction.target;
  const { type, customEntryPoint } = transaction.entryPoint;
  let deployEntryPoint: string | undefined;

  if (native) {
    const auctionEntryPoint = AUCTION_ENTRY_POINTS[type];

    if (type === TransactionEntryPointEnum.Transfer) {
      if (sessionVariant !== 'transfer') {
        fail('target');
      }

      deployEntryPoint = type;
    } else if (auctionEntryPoint) {
      const auctionHash = AuctionManagerContractHashMap[transaction.chainName as CasperNetworkName];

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

  const transactionArgs = argsByName(transaction.args.args);
  const deployArgs = argsByName(session.getArgs().args);

  if (
    transactionArgs.size !== deployArgs.size ||
    [...transactionArgs].some(([name, bytes]) => deployArgs.get(name) !== bytes)
  ) {
    fail('args');
  }
};
