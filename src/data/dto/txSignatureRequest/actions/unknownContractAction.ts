import { Transaction, TransactionEntryPointEnum } from 'casper-js-sdk';
import {
  IAccountInfo,
  IContractPackage,
  ITxSignatureRequestUnknownContractAction,
} from '../../../../domain';
import { Maybe } from '../../../../typings';
import { getContractInfo } from '../common';
import { getTxSignatureRequestArgs } from './argumentsParser';
import { getTxSignatureRequestBurn } from './nativeBurn';

export function getTxSignatureRequestUnknownContractAction(
  tx: Transaction,
  accountInfoMap: Record<string, IAccountInfo> = {},
  contractPackage: Maybe<IContractPackage>,
  csprFiatRate: string,
): ITxSignatureRequestUnknownContractAction {
  const namedKey =
    tx.target.stored?.id?.byName ?? tx.target.stored?.id?.byPackageName?.name ?? null;
  const contractInfo = getContractInfo(tx, contractPackage);
  const nativeEntryPoint =
    tx.entryPoint.type === TransactionEntryPointEnum.Custom ? null : tx.entryPoint.type;

  return {
    ...contractInfo,
    contractName: namedKey !== null ? `named key: ${namedKey}` : contractInfo.contractName,
    args: getTxSignatureRequestArgs(tx.args, accountInfoMap, tx.chainName),
    iconUrl: contractPackage?.iconUrl ?? null,
    entryPoint: nativeEntryPoint ?? tx.entryPoint.customEntryPoint ?? '',
    nativeEntryPoint,
    namedKey,
    burn: getTxSignatureRequestBurn(tx, csprFiatRate),
    type: 'UNKNOWN',
  };
}
