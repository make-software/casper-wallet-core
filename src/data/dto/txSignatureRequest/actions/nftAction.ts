import { Transaction } from 'casper-js-sdk';
import {
  IAccountInfo,
  IContractPackage,
  ITxSignatureRequestNFTAction,
  NftStandard,
} from '../../../../domain';
import { Maybe } from '../../../../typings';
import { getAccountInfoFromMap, getNftTokenUrlsMap } from '../../common';
import {
  getAccountKeyDataFromCLValue,
  getCollectionHashFormArgs,
  getContractInfo,
  getNftTokenIdsFromArguments,
  getNftTokensQuantity,
} from '../common';
import { getTxSignatureRequestArgs } from './argumentsParser';

/** Argument names holding each party of an NFT entry point; null when the entry point has none. */
export const NFT_PARTY_ARGS: Record<
  NftStandard,
  Record<string, { recipient: Maybe<string>; owner: Maybe<string> }>
> = {
  CEP47: {
    transfer: { recipient: 'recipient', owner: null },
    transfer_from: { recipient: 'recipient', owner: 'sender' },
    approve: { recipient: 'spender', owner: null },
    mint: { recipient: 'recipient', owner: null },
    burn: { recipient: 'owner', owner: 'owner' },
    update_token_meta: { recipient: null, owner: null },
  },
  CEP78: {
    transfer: { recipient: 'target_key', owner: 'source_key' },
    approve: { recipient: 'spender', owner: null },
    set_approval_for_all: { recipient: 'operator', owner: null },
    mint: { recipient: 'token_owner', owner: null },
    burn: { recipient: null, owner: null },
    update_token_meta: { recipient: null, owner: null },
  },
  CEP95: {
    transfer_from: { recipient: 'to', owner: 'from' },
    safe_transfer_from: { recipient: 'to', owner: 'from' },
    approve: { recipient: 'spender', owner: null },
    set_approval_for_all: { recipient: 'operator', owner: null },
  },
};

export function getTxSignatureRequestNFTAction(
  tx: Transaction,
  accountInfoMap: Record<string, IAccountInfo> = {},
  contractPackage: Maybe<IContractPackage>,
  collectionContractPackage: Maybe<IContractPackage>,
  standard: NftStandard,
): ITxSignatureRequestNFTAction {
  const { recipient, owner, consumed } = getNftParties(tx, standard);
  const recipientKey = recipient?.accountKey ?? '';
  const recipientKeyType = recipient?.keyType ?? 'accountHash';
  const recipientAccountInfo = getAccountInfoFromMap(
    accountInfoMap,
    recipientKey,
    recipientKeyType,
  );

  const collectionHash = getCollectionHashFormArgs(tx);
  const nftTokenIds = getNftTokenIdsFromArguments(tx);
  const nftTokenUrlsMap = getNftTokenUrlsMap(nftTokenIds, tx.chainName, collectionHash);

  return {
    type: 'NFT',
    entryPoint: tx.entryPoint.customEntryPoint ?? '',
    amountOfNFTs: getNftTokensQuantity(tx, ['approve', 'update_token_meta']),
    iconUrl: contractPackage?.iconUrl ?? null,
    nftTokenIds,
    nftTokenUrlsMap,
    recipientAccountInfo,
    recipientKey: recipientAccountInfo?.publicKey || recipientKey,
    recipientKeyType: recipientAccountInfo?.publicKey ? 'publicKey' : recipientKeyType,
    collectionHash,
    collectionName: collectionContractPackage?.name ?? null,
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

function getNftParties(tx: Transaction, standard: NftStandard) {
  const entryPoint = (tx.entryPoint.customEntryPoint ?? '').toLowerCase();
  const partyArgs = NFT_PARTY_ARGS[standard][entryPoint] ?? { recipient: null, owner: null };
  const read = (name: Maybe<string>) =>
    name ? getAccountKeyDataFromCLValue(tx.args.getByName(name)) : null;

  const recipient = read(partyArgs.recipient);
  const owner = read(partyArgs.owner);
  const consumed = new Set<string>();

  if (recipient && partyArgs.recipient) {
    consumed.add(partyArgs.recipient);
  }

  if (owner && partyArgs.owner) {
    consumed.add(partyArgs.owner);
  }

  return { recipient, owner, consumed };
}
