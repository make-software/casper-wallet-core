import { Account, CLTypeList, CLValue, Transaction, TypeID } from 'casper-js-sdk';
import { Maybe } from '../../../../typings';
import {
  IAccountInfo,
  IAssociatedKeyOmitted,
  IAssociatedKeysUpdate,
  IContractPackage,
  ITxSignatureRequestAssociatedKeysAction,
} from '../../../../domain';
import { getAccountInfoFromMap } from '../../common';
import { getContractInfo } from '../common';
import { getTxSignatureRequestArgs } from './argumentsParser';

const SET_KEYS_ENTRY_POINT = 'set_associated_keys';
const SET_KEYS_ARG_NAMES = ['deployment_threshold', 'key_management_threshold', 'keys', 'weights'];

type UnknownStateUpdate = Extract<IAssociatedKeysUpdate, { isCurrentStateKnown: false }>;

export function getTxSignatureRequestAssociatedKeysAction(
  tx: Transaction,
  accountInfoMap: Record<string, IAccountInfo>,
  contractPackage: Maybe<IContractPackage>,
  senderAccount: Maybe<Account> = null,
): ITxSignatureRequestAssociatedKeysAction {
  return {
    type: 'ASSOCIATED_KEYS',
    ...getContractInfo(tx, contractPackage),
    entryPoint: tx.entryPoint.customEntryPoint ?? '',
    args: getTxSignatureRequestArgs(tx.args, accountInfoMap, tx.chainName),
    keysUpdate: getKeysUpdate(tx, accountInfoMap, senderAccount),
  };
}

function getKeysUpdate(
  tx: Transaction,
  accountInfoMap: Record<string, IAccountInfo>,
  senderAccount: Maybe<Account>,
): Maybe<IAssociatedKeysUpdate> {
  try {
    if (tx.entryPoint.customEntryPoint !== SET_KEYS_ENTRY_POINT) {
      return null;
    }

    const names = [...tx.args.args.keys()];

    if (
      names.length !== SET_KEYS_ARG_NAMES.length ||
      !SET_KEYS_ARG_NAMES.every(name => names.includes(name))
    ) {
      return null;
    }

    const deploymentThreshold = readU8(tx.args.getByName('deployment_threshold'));
    const keyManagementThreshold = readU8(tx.args.getByName('key_management_threshold'));
    const keys = readList(tx.args.getByName('keys'), TypeID.Key);
    const weights = readList(tx.args.getByName('weights'), TypeID.U8);

    if (
      deploymentThreshold === null ||
      keyManagementThreshold === null ||
      !keys ||
      !weights ||
      keys.length !== weights.length
    ) {
      return null;
    }

    const accountHashes = keys.map(key => key.key?.account?.toHex() ?? null);
    const keyWeights = weights.map(readU8);

    if (accountHashes.includes(null) || keyWeights.includes(null)) {
      return null;
    }

    const update: UnknownStateUpdate = {
      keys: accountHashes.map((accountHash, index) => ({
        accountHash: accountHash as string,
        accountInfo: getAccountInfoFromMap(accountInfoMap, accountHash as string, 'accountHash'),
        weight: keyWeights[index] as number,
        currentWeight: null,
        kind: 'unknown',
      })),
      deploymentThreshold: { value: deploymentThreshold, currentValue: null },
      keyManagementThreshold: { value: keyManagementThreshold, currentValue: null },
      isCurrentStateKnown: false,
    };

    return compareWithAccount(update, senderAccount, accountInfoMap);
  } catch {
    return null;
  }
}

function readU8(value: CLValue | undefined): Maybe<number> {
  return value?.type.getTypeID() === TypeID.U8 && value.ui8 ? value.ui8.toNumber() : null;
}

function readList(value: CLValue | undefined, elementType: TypeID): Maybe<CLValue[]> {
  if (
    !(value?.type instanceof CLTypeList) ||
    value.type.elementsType.getTypeID() !== elementType ||
    !value.list
  ) {
    return null;
  }

  const elements = value.list.elements ?? [];

  return elements.every(element => element.type.getTypeID() === elementType) ? elements : null;
}

function compareWithAccount(
  update: UnknownStateUpdate,
  senderAccount: Maybe<Account>,
  accountInfoMap: Record<string, IAccountInfo>,
): IAssociatedKeysUpdate {
  if (!senderAccount) {
    return update;
  }

  const current = new Map(
    senderAccount.associatedKeys.map(key => [key.accountHash.toHex(), key.weight]),
  );
  const requested = new Set(update.keys.map(key => key.accountHash));

  const compared = update.keys.map(({ accountHash, accountInfo, weight }) => {
    const currentWeight = current.get(accountHash);

    return currentWeight === undefined
      ? { accountHash, accountInfo, weight, currentWeight: null, kind: 'added' as const }
      : {
          accountHash,
          accountInfo,
          weight,
          currentWeight,
          kind: currentWeight === weight ? ('unchanged' as const) : ('updated' as const),
        };
  });

  const omitted = [...current.entries()]
    .filter(([accountHash]) => !requested.has(accountHash))
    .map<IAssociatedKeyOmitted>(([accountHash, currentWeight]) => ({
      accountHash,
      accountInfo: getAccountInfoFromMap(accountInfoMap, accountHash, 'accountHash'),
      weight: null,
      currentWeight,
      kind: 'omitted',
    }));

  return {
    keys: [...compared, ...omitted],
    deploymentThreshold: {
      value: update.deploymentThreshold.value,
      currentValue: senderAccount.actionThresholds.deployment,
    },
    keyManagementThreshold: {
      value: update.keyManagementThreshold.value,
      currentValue: senderAccount.actionThresholds.keyManagement,
    },
    isCurrentStateKnown: true,
  };
}
