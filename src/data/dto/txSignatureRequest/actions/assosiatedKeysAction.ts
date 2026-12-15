import { Account, CLValue, Transaction, TypeID } from 'casper-js-sdk';
import { Maybe } from '../../../../typings';
import {
  IAccountInfo,
  IAssociatedKeysUpdate,
  IContractPackage,
  ITxSignatureRequestAssociatedKeysAction,
} from '../../../../domain';
import { getAccountInfoFromMap } from '../../common';
import { getContractInfo } from '../common';
import { getTxSignatureRequestArgs } from './argumentsParser';

const SET_KEYS_ENTRY_POINT = 'set_associated_keys';
const SET_KEYS_ARG_NAMES = ['deployment_threshold', 'key_management_threshold', 'keys', 'weights'];

export function getTxSignatureRequestAssociatedKeysAction(
  tx: Transaction,
  accountInfoMap: Record<string, IAccountInfo>,
  contractPackage: Maybe<IContractPackage>,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  senderAccount: Maybe<Account> = null,
): ITxSignatureRequestAssociatedKeysAction {
  return {
    type: 'ASSOCIATED_KEYS',
    ...getContractInfo(tx, contractPackage),
    entryPoint: tx.entryPoint.customEntryPoint ?? '',
    args: getTxSignatureRequestArgs(tx.args, accountInfoMap, tx.chainName),
    keysUpdate: getKeysUpdate(tx, accountInfoMap),
  };
}

function getKeysUpdate(
  tx: Transaction,
  accountInfoMap: Record<string, IAccountInfo>,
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

    return {
      keys: accountHashes.map((accountHash, index) => ({
        accountHash: accountHash as string,
        accountInfo: getAccountInfoFromMap(accountInfoMap, accountHash as string, 'accountHash'),
        weight: keyWeights[index],
        currentWeight: null,
        kind: 'unknown',
      })),
      deploymentThreshold: { value: deploymentThreshold, currentValue: null },
      keyManagementThreshold: { value: keyManagementThreshold, currentValue: null },
      isCurrentStateKnown: false,
    };
  } catch {
    return null;
  }
}

function readU8(value: CLValue | undefined): Maybe<number> {
  return value?.type.getTypeID() === TypeID.U8 && value.ui8 ? value.ui8.toNumber() : null;
}

function readList(value: CLValue | undefined, elementType: TypeID): Maybe<CLValue[]> {
  if (value?.type.getTypeID() !== TypeID.List || !value.list) {
    return null;
  }

  const elements = value.list.elements ?? [];

  return elements.every(element => element.type.getTypeID() === elementType) ? elements : null;
}
