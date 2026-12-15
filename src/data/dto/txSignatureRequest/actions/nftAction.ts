import { CLValue, Transaction, TypeID } from 'casper-js-sdk';
import {
  IAccountInfo,
  IContractPackage,
  ITxSignatureRequestNFTAction,
  NftStandard,
} from '../../../../domain';
import { Maybe } from '../../../../typings';
import { getAccountInfoFromMap, getNftTokenUrlsMap } from '../../common';
import { getAccountKeyDataFromCLValue, getContractInfo } from '../common';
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

/**
 * Where an NFT entry point carries its token: a List<U256>, CEP-47 mint's optional List<U256> with a
 * count from `countArg` when it is absent, one typed argument, CEP-78's id-or-hash, CEP-78 mint, or none.
 */
export type NftTokenSource =
  | { kind: 'list'; arg: string }
  | { kind: 'mintList'; arg: string; countArg: string }
  | { kind: 'single'; arg: string; type: TypeID }
  | { kind: 'idOrHash' }
  | { kind: 'mint' }
  | { kind: 'none' };

/** Token source of each NFT entry point per standard. An entry point not listed has an unknown token. */
export const NFT_TOKEN_ARGS: Record<NftStandard, Record<string, NftTokenSource>> = {
  CEP47: {
    transfer: { kind: 'list', arg: 'token_ids' },
    transfer_from: { kind: 'list', arg: 'token_ids' },
    approve: { kind: 'list', arg: 'token_ids' },
    mint: { kind: 'mintList', arg: 'token_ids', countArg: 'token_metas' },
    burn: { kind: 'list', arg: 'token_ids' },
    update_token_meta: { kind: 'single', arg: 'token_id', type: TypeID.U256 },
  },
  CEP78: {
    transfer: { kind: 'idOrHash' },
    approve: { kind: 'idOrHash' },
    burn: { kind: 'idOrHash' },
    update_token_meta: { kind: 'idOrHash' },
    mint: { kind: 'mint' },
    set_approval_for_all: { kind: 'none' },
  },
  CEP95: {
    transfer_from: { kind: 'single', arg: 'token_id', type: TypeID.U256 },
    safe_transfer_from: { kind: 'single', arg: 'token_id', type: TypeID.U256 },
    approve: { kind: 'single', arg: 'token_id', type: TypeID.U256 },
    set_approval_for_all: { kind: 'none' },
  },
};

const NFT_UNCOUNTED_ENTRY_POINTS = ['approve', 'update_token_meta'];

export function getTxSignatureRequestNFTAction(
  tx: Transaction,
  accountInfoMap: Record<string, IAccountInfo> = {},
  contractPackage: Maybe<IContractPackage>,
  collectionContractPackage: Maybe<IContractPackage>,
  standard: NftStandard,
): ITxSignatureRequestNFTAction {
  const { recipient, owner, consumed } = getNftParties(tx, standard);
  const entryPoint = (tx.entryPoint.customEntryPoint ?? '').toLowerCase();
  const tokens = getNftTokens(tx, standard);
  tokens.consumed.forEach(name => consumed.add(name));
  const recipientKey = recipient?.accountKey ?? '';
  const recipientKeyType = recipient?.keyType ?? 'accountHash';
  const recipientAccountInfo = getAccountInfoFromMap(
    accountInfoMap,
    recipientKey,
    recipientKeyType,
  );

  const contractInfo = getContractInfo(tx, contractPackage);
  const collectionHash = contractInfo.contractPackageHash ?? '';
  const nftTokenIds = tokens.ids;
  const nftTokenUrlsMap = getNftTokenUrlsMap(nftTokenIds, tx.chainName, collectionHash);

  return {
    type: 'NFT',
    entryPoint: tx.entryPoint.customEntryPoint ?? '',
    amountOfNFTs: NFT_UNCOUNTED_ENTRY_POINTS.includes(entryPoint) ? null : tokens.count,
    isTokenUnknown: tokens.isUnknown,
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
    ...contractInfo,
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

type NftTokens = { ids: string[]; count: number | null; isUnknown: boolean; consumed: string[] };

const TOKEN_ID_MAX_LENGTH = 256;
const NON_PRINTING_CHARACTER = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

const unknownTokens = (): NftTokens => ({ ids: [], count: null, isUnknown: true, consumed: [] });

function isDisplayableTokenId(id: string): boolean {
  return id.trim() !== '' && id.length <= TOKEN_ID_MAX_LENGTH && !NON_PRINTING_CHARACTER.test(id);
}

function readSingleToken(tx: Transaction, arg: string, type: TypeID): string | null {
  const value = tx.args.getByName(arg);

  if (value?.type.getTypeID() !== type) {
    return null;
  }

  const id = value.toString();

  return isDisplayableTokenId(id) ? id : null;
}

function readU256List(value: CLValue): string[] | null {
  const elements = value.type.getTypeID() === TypeID.List ? (value.list?.elements ?? []) : [];
  const isValid = elements.length > 0 && elements.every(e => e.type.getTypeID() === TypeID.U256);

  return isValid ? elements.map(e => e.toString()) : null;
}

function getNftTokens(tx: Transaction, standard: NftStandard): NftTokens {
  const entryPoint = (tx.entryPoint.customEntryPoint ?? '').toLowerCase();
  const source = NFT_TOKEN_ARGS[standard][entryPoint];

  if (!source) {
    return unknownTokens();
  }

  switch (source.kind) {
    case 'none':
      return { ids: [], count: null, isUnknown: false, consumed: [] };
    case 'single': {
      const id = readSingleToken(tx, source.arg, source.type);

      return id === null
        ? unknownTokens()
        : { ids: [id], count: 1, isUnknown: false, consumed: [source.arg] };
    }
    case 'list': {
      const value = tx.args.getByName(source.arg);
      const ids = value ? readU256List(value) : null;

      return ids
        ? { ids, count: ids.length, isUnknown: false, consumed: [source.arg] }
        : unknownTokens();
    }
    case 'mintList': {
      const value = tx.args.getByName(source.arg);
      const list = value?.type.getTypeID() === TypeID.Option ? value.option?.inner : value;

      if (list) {
        const ids = readU256List(list);

        return ids
          ? { ids, count: ids.length, isUnknown: false, consumed: [source.arg] }
          : unknownTokens();
      }

      const counted = tx.args.getByName(source.countArg);
      const count =
        counted?.type.getTypeID() === TypeID.List ? (counted.list?.elements.length ?? 0) : 0;

      return count > 0 ? { ids: [], count, isUnknown: false, consumed: [] } : unknownTokens();
    }
    case 'idOrHash': {
      const hasId = tx.args.getByName('token_id') !== undefined;
      const hasHash = tx.args.getByName('token_hash') !== undefined;

      if (hasId === hasHash) {
        return unknownTokens();
      }

      const arg = hasId ? 'token_id' : 'token_hash';
      const id = readSingleToken(tx, arg, hasId ? TypeID.U64 : TypeID.String);

      return id === null
        ? unknownTokens()
        : { ids: [id], count: 1, isUnknown: false, consumed: [arg] };
    }
    case 'mint': {
      const hash = readSingleToken(tx, 'token_hash', TypeID.String);

      if (hash === null && tx.args.getByName('token_hash') !== undefined) {
        return unknownTokens();
      }

      return {
        ids: hash ? [hash] : [],
        count: 1,
        isUnknown: false,
        consumed: hash ? ['token_hash'] : [],
      };
    }
  }
}
