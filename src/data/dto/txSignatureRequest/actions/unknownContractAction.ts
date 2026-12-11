import { Transaction } from 'casper-js-sdk';
import {
  IAccountInfo,
  IContractPackage,
  ITxSignatureRequestUnknownContractAction,
} from '../../../../domain';
import { Maybe } from '../../../../typings';
import { getContractInfo } from '../common';
import { getTxSignatureRequestArgs } from './argumentsParser';

export function getTxSignatureRequestUnknownContractAction(
  tx: Transaction,
  accountInfoMap: Record<string, IAccountInfo> = {},
  contractPackage: Maybe<IContractPackage>,
): ITxSignatureRequestUnknownContractAction {
  const namedKey =
    tx.target.stored?.id?.byName ?? tx.target.stored?.id?.byPackageName?.name ?? null;
  const contractInfo = getContractInfo(tx, contractPackage);

  return {
    ...contractInfo,
    contractName: namedKey !== null ? `named key: ${namedKey}` : contractInfo.contractName,
    args: getTxSignatureRequestArgs(tx.args, accountInfoMap, tx.chainName),
    iconUrl: contractPackage?.iconUrl ?? null,
    entryPoint: tx.entryPoint.customEntryPoint ?? '',
    namedKey,
    type: 'UNKNOWN',
  };
}
