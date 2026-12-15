import { Transaction, TypeID } from 'casper-js-sdk';
import {
  IAccountInfo,
  ICasperMarketDeploy,
  IContractPackage,
  ITxSignatureRequestCasperMarketAction,
} from '../../../../domain';
import { Maybe } from '../../../../typings';
import {
  getAccountInfoFromMap,
  getNftTokenUrlsMap,
  knownCsprAmount,
  UNKNOWN_AMOUNT,
} from '../../common';
import {
  getAccountKeyDataFromCLValue,
  getCollectionHashFormArgs,
  getContractInfo,
  getNftTokenIdsFromArguments,
  getNftTokensQuantity,
} from '../common';

const MARKET_AMOUNT_TYPES = [TypeID.U64, TypeID.U128, TypeID.U256, TypeID.U512];

export function getTxSignatureRequestCasperMarketAction(
  tx: Transaction,
  accountInfoMap: Record<string, IAccountInfo> = {},
  csprFiatRate: string,
  contractPackage: Maybe<IContractPackage>,
  collectionContractPackage: Maybe<IContractPackage>,
): ITxSignatureRequestCasperMarketAction {
  const amountArg = tx.args.getByName('amount');
  const amountFields =
    amountArg && MARKET_AMOUNT_TYPES.includes(amountArg.type.getTypeID())
      ? knownCsprAmount(amountArg.toString(), csprFiatRate)
      : UNKNOWN_AMOUNT;

  const { offererHash, offererHashType } = getOffererFormTx(tx);
  const offererAccountInfo = getAccountInfoFromMap(accountInfoMap, offererHash, offererHashType);

  const collectionHash = getCollectionHashFormArgs(tx);
  const nftTokenIds = getNftTokenIdsFromArguments(tx);
  const nftTokenUrlsMap = getNftTokenUrlsMap(nftTokenIds, tx.chainName, collectionHash);

  return {
    type: 'CSPR_MARKET',
    ...amountFields,
    collectionHash,
    collectionName: collectionContractPackage?.name ?? null,
    entryPoint: tx.entryPoint.customEntryPoint ?? '',
    iconUrl: contractPackage?.iconUrl ?? null,
    amountOfNFTs: getNftTokensQuantity(tx, ['list_token', 'delist_token']),
    nftTokenIds,
    nftTokenUrlsMap,
    offererAccountInfo,
    offererHash: offererAccountInfo?.publicKey || offererHash,
    offererHashType: offererAccountInfo?.publicKey ? 'publicKey' : offererHashType,
    ...getContractInfo(tx, contractPackage),
  };
}

function getOffererFormTx(
  tx: Transaction,
): Pick<ICasperMarketDeploy, 'offererHash' | 'offererHashType'> {
  const offererHash = getAccountKeyDataFromCLValue(tx.args.getByName('offerer'));

  return {
    offererHash: offererHash?.accountKey ?? '',
    offererHashType: offererHash?.keyType ?? 'accountHash',
  };
}
