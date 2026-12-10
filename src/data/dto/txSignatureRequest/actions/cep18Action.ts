import { Transaction } from 'casper-js-sdk';
import { IAccountInfo, IContractPackage, ITxSignatureRequestCep18Action } from '../../../../domain';
import { Maybe } from '../../../../typings';
import { formatTokenBalance, getDecimalTokenBalance } from '../../../../utils';
import { getAccountKeyDataFromCLValue, getContractInfo } from '../common';
import { getAccountInfoFromMap } from '../../common';
import { getTxSignatureRequestArgs } from './argumentsParser';

/** Highest contract-package `decimals` applied to the displayed amount; anything else shows the raw amount. */
export const MAX_CEP18_DECIMALS = 18;

export function getTxSignatureRequestCep18Action(
  tx: Transaction,
  accountInfoMap: Record<string, IAccountInfo> = {},
  contractPackage: Maybe<IContractPackage>,
): ITxSignatureRequestCep18Action {
  const rawDecimals = contractPackage?.decimals;
  const hasTrustedDecimals =
    contractPackage?.hasDecimals !== false &&
    Number.isInteger(rawDecimals) &&
    (rawDecimals as number) >= 0 &&
    (rawDecimals as number) <= MAX_CEP18_DECIMALS;
  const decimals = hasTrustedDecimals ? (rawDecimals as number) : 0;
  const symbol = hasTrustedDecimals ? (contractPackage?.symbol ?? '') : '';

  const amount = tx.args.getByName('amount')?.toString() ?? '0';

  const { recipient, owner, consumed } = getCep18Parties(tx);
  const recipientKey = recipient?.accountKey ?? '';
  const recipientKeyType = recipient?.keyType ?? 'accountHash';

  const recipientAccountInfo = getAccountInfoFromMap(
    accountInfoMap,
    recipientKey,
    recipientKeyType,
  );

  return {
    amount,
    decimalAmount: getDecimalTokenBalance(amount, decimals),
    formattedDecimalAmount: formatTokenBalance(amount, decimals),
    fiatAmount: '',
    recipientAccountInfo,
    recipientKey: recipientAccountInfo?.publicKey || recipientKey,
    recipientKeyType: recipientAccountInfo?.publicKey ? 'publicKey' : recipientKeyType,
    decimals,
    symbol,
    type: 'CEP18',
    entryPoint: tx.entryPoint.customEntryPoint ?? '',
    iconUrl: contractPackage?.iconUrl ?? null,
    ownerKey: owner?.accountKey ?? null,
    ownerKeyType: owner?.keyType ?? null,
    ownerAccountInfo: owner
      ? getAccountInfoFromMap(accountInfoMap, owner.accountKey, owner.keyType)
      : null,
    args: Object.fromEntries(
      Object.entries(getTxSignatureRequestArgs(tx.args, accountInfoMap, tx.chainName)).filter(
        ([name]) => !consumed.has(name),
      ),
    ),
    ...getContractInfo(tx, contractPackage),
  };
}

/** Argument names holding each party of a CEP-18 entry point; null when the entry point has none. */
export const CEP18_PARTY_ARGS: Record<string, { recipient: Maybe<string>; owner: Maybe<string> }> =
  {
    transfer: { recipient: 'recipient', owner: null },
    transfer_from: { recipient: 'recipient', owner: 'owner' },
    approve: { recipient: 'spender', owner: null },
    increase_allowance: { recipient: 'spender', owner: null },
    decrease_allowance: { recipient: 'spender', owner: null },
    mint: { recipient: 'owner', owner: null },
    burn: { recipient: null, owner: 'owner' },
  };

function getCep18Parties(tx: Transaction) {
  const entryPoint = (tx.entryPoint.customEntryPoint ?? '').toLowerCase();
  const partyArgs = CEP18_PARTY_ARGS[entryPoint] ?? { recipient: null, owner: null };

  const recipient = partyArgs.recipient
    ? getAccountKeyDataFromCLValue(tx.args.getByName(partyArgs.recipient))
    : null;
  const owner = partyArgs.owner
    ? getAccountKeyDataFromCLValue(tx.args.getByName(partyArgs.owner))
    : null;

  const consumed = new Set<string>(['amount']);

  if (recipient && partyArgs.recipient) {
    consumed.add(partyArgs.recipient);
  }

  if (owner && partyArgs.owner) {
    consumed.add(partyArgs.owner);
  }

  return { recipient, owner, consumed };
}
