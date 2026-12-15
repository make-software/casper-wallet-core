import {
  EntryPointType,
  Transaction,
  TransactionEntryPointEnum,
  StateGetAccountInfo,
  TypeID,
} from 'casper-js-sdk';

import {
  AccountKeyType,
  AssociatedKeysContractInfo,
  AuctionManagerContractInfo,
  CasperNetwork,
  CSPRMarketContractInfo,
  IAccountInfo,
  IContractInfo,
  IContractPackage,
  ISignaturesCollectedInfo,
  ITxSignatureRequest,
  ITxSignatureRequestAccountAuthority,
  ITxSignatureRequestActionUnion,
  ITxSignatureRequestPayment,
  NftStandard,
} from '../../../domain';
import { Maybe } from '../../../typings';
import { isKeysEqual, isTxSignatureRequestAssociatedKeysAction } from '../../../utils';
import {
  deriveKeyType,
  getAccountInfoFromMap,
  getNftStandard,
  isCep18Action,
  isNftSignatureRequestAction,
} from '../common';
import {
  getTxSignatureRequestAssociatedKeysAction,
  getTxSignatureRequestAuctionAction,
  getTxSignatureRequestCasperMarketAction,
  getTxSignatureRequestCep18Action,
  getTxSignatureRequestNativeCsprAction,
  getTxSignatureRequestNFTAction,
  getTxSignatureRequestUnknownContractAction,
  getTxSignatureRequestWasmAction,
  getTxSignatureRequestWasmProxyAction,
} from './actions';
import { getTxSignatureRequestAccountAuthority } from './accountAuthority';
import { checkIsWasmProxyTx } from './common';
import { getTxSignatureRequestPayment } from './payment';

export interface TxSignatureRequestDtoProps {
  tx: Transaction;
  network: Maybe<CasperNetwork>;
  signingPublicKeyHex: string;
  csprFiatRate: string;
  accountInfoMap: Record<string, IAccountInfo>;
  contractPackage: Maybe<IContractPackage>;
  collectionContractPackage: Maybe<IContractPackage>;
  rpcAccountInfo: Maybe<StateGetAccountInfo>;
  isWasmProxyOnApi: Maybe<boolean>;
  /** Type of the called stored entry point, from the node; omitted or `null` when not read. */
  targetEntryPointType?: Maybe<EntryPointType>;
  /** From the node: `true` lets a call pinned to the package's latest version keep its card. */
  targetIsLatestPackageVersion?: boolean;
  /** From the node: `true` when the target's owner can still change what the call runs. */
  targetIsUpgradable?: boolean;
}

export class TxSignatureRequestDto implements ITxSignatureRequest {
  constructor({
    tx,
    network,
    signingPublicKeyHex,
    csprFiatRate,
    accountInfoMap = {},
    contractPackage,
    collectionContractPackage,
    rpcAccountInfo,
    isWasmProxyOnApi,
    targetEntryPointType = null,
    targetIsLatestPackageVersion = false,
    targetIsUpgradable = false,
  }: TxSignatureRequestDtoProps) {
    this.txHash = tx.hash.toHex();
    this.id = this.txHash;
    this.chainName = tx.chainName;
    this.expires = new Date(tx.timestamp.toMilliseconds() + tx.ttl.toMilliseconds()).toISOString();
    this.rawJson = JSON.stringify(tx.toJSON(), null, ' ');

    const signingKeyType = deriveKeyType(signingPublicKeyHex);
    this.signingAccountInfo = getAccountInfoFromMap(
      accountInfoMap,
      signingPublicKeyHex,
      signingKeyType,
    );
    this.signingKey = this.signingAccountInfo?.publicKey || signingPublicKeyHex;
    this.signingKeyType = this.signingAccountInfo?.publicKey ? 'publicKey' : signingKeyType;

    const senderKey =
      tx.initiatorAddr.publicKey?.toHex() ?? tx.initiatorAddr.accountHash?.toHex() ?? '';
    const senderKeyType = deriveKeyType(senderKey);
    this.senderAccountInfo = getAccountInfoFromMap(accountInfoMap, senderKey, senderKeyType);
    this.senderKey = this.senderAccountInfo?.publicKey || senderKey;
    this.senderKeyType = this.senderAccountInfo?.publicKey ? 'publicKey' : senderKeyType;

    this.payment = getTxSignatureRequestPayment(tx, csprFiatRate);
    this.paymentAmount = this.payment.kind === 'amount' ? this.payment.amount : 'N/A';
    this.formattedPaymentAmount =
      this.payment.kind === 'amount' ? this.payment.formattedDecimalAmount : 'N/A';
    this.fiatPaymentAmount = this.payment.kind === 'amount' ? this.payment.fiatAmount : '';

    this.memo = getTxMemo(tx);
    this.signaturesCollected = getSignaturesCollected(tx, accountInfoMap, rpcAccountInfo);

    this.action = getTxSignatureRequestAction(
      tx,
      csprFiatRate,
      network,
      this.senderKey,
      accountInfoMap,
      contractPackage,
      collectionContractPackage,
      isWasmProxyOnApi ?? false,
      targetIsLatestPackageVersion,
      rpcAccountInfo,
    );

    const isKnownContractCall =
      !!network &&
      ([AuctionManagerContractInfo, CSPRMarketContractInfo].some(info =>
        isContractSpecificContractCall(tx, info[network]),
      ) ||
        (isTxSignatureRequestAssociatedKeysAction(this.action) && this.action.keysUpdate !== null));
    this.accountAuthority = getTxSignatureRequestAccountAuthority(
      tx,
      this.payment,
      targetEntryPointType,
      isKnownContractCall,
      targetIsUpgradable,
    );
  }

  readonly id: string;
  readonly txHash: string;
  readonly chainName: string;
  readonly expires: string;
  readonly memo: Maybe<string>;
  readonly rawJson: string;

  readonly action: ITxSignatureRequestActionUnion;

  readonly senderKey: string;
  readonly senderKeyType: AccountKeyType;
  readonly senderAccountInfo: Maybe<IAccountInfo>;

  readonly signingKey: string;
  readonly signingAccountInfo: Maybe<IAccountInfo>;
  readonly signingKeyType: AccountKeyType;

  readonly paymentAmount: string;
  readonly formattedPaymentAmount: string;
  readonly fiatPaymentAmount: string;
  readonly payment: ITxSignatureRequestPayment;
  readonly accountAuthority: ITxSignatureRequestAccountAuthority[];

  readonly signaturesCollected: ISignaturesCollectedInfo[];
}

export function getTxSignatureRequestAction(
  tx: Transaction,
  csprFiatRate: string,
  network: Maybe<CasperNetwork>,
  senderPublicKeyHex: string,
  accountInfoMap: Record<string, IAccountInfo> = {},
  contractPackage: Maybe<IContractPackage>,
  collectionContractPackage: Maybe<IContractPackage>,
  isWasmProxyOnApi: boolean,
  targetIsLatestPackageVersion = false,
  rpcAccountInfo: Maybe<StateGetAccountInfo> = null,
): ITxSignatureRequestActionUnion {
  const entryPointType: TransactionEntryPointEnum = tx.entryPoint.type;
  const contractTypeId = callsLatestPackageVersion(tx, targetIsLatestPackageVersion)
    ? contractPackage?.latestVersionContractTypeId
    : null;

  switch (entryPointType) {
    case TransactionEntryPointEnum.Transfer:
      return getTxSignatureRequestNativeCsprAction(tx, csprFiatRate, accountInfoMap);

    case TransactionEntryPointEnum.AddBid:
    case TransactionEntryPointEnum.WithdrawBid:
    case TransactionEntryPointEnum.Delegate:
    case TransactionEntryPointEnum.Undelegate:
    case TransactionEntryPointEnum.Redelegate:
    case TransactionEntryPointEnum.ActivateBid:
    case TransactionEntryPointEnum.ChangeBidPublicKey:
    case TransactionEntryPointEnum.AddReservations:
    case TransactionEntryPointEnum.CancelReservations:
      return (
        getTxSignatureRequestAuctionAction(
          tx,
          accountInfoMap,
          csprFiatRate,
          senderPublicKeyHex,
          contractPackage,
        ) ??
        getTxSignatureRequestUnknownContractAction(
          tx,
          accountInfoMap,
          contractPackage,
          csprFiatRate,
        )
      );

    case TransactionEntryPointEnum.Call: {
      const isWasmProxyTx = checkIsWasmProxyTx(tx, isWasmProxyOnApi);

      if (isWasmProxyTx) {
        return (
          getTxSignatureRequestWasmProxyAction(tx, csprFiatRate, accountInfoMap, contractPackage) ??
          getTxSignatureRequestWasmAction(tx, csprFiatRate, accountInfoMap)
        );
      }

      return getTxSignatureRequestWasmAction(tx, csprFiatRate, accountInfoMap);
    }

    case TransactionEntryPointEnum.Custom: {
      if (network && isContractSpecificContractCall(tx, AuctionManagerContractInfo[network])) {
        return (
          getTxSignatureRequestAuctionAction(
            tx,
            accountInfoMap,
            csprFiatRate,
            senderPublicKeyHex,
            contractPackage,
          ) ??
          getTxSignatureRequestUnknownContractAction(
            tx,
            accountInfoMap,
            contractPackage,
            csprFiatRate,
          )
        );
      } else if (
        network &&
        isContractSpecificContractCall(tx, AssociatedKeysContractInfo[network])
      ) {
        return getTxSignatureRequestAssociatedKeysAction(
          tx,
          accountInfoMap,
          contractPackage,
          rpcAccountInfo?.account ?? null,
        );
      } else if (network && isContractSpecificContractCall(tx, CSPRMarketContractInfo[network])) {
        return getTxSignatureRequestCasperMarketAction(
          tx,
          accountInfoMap,
          csprFiatRate,
          contractPackage,
          collectionContractPackage,
        );
      } else if (
        isCep18Action(tx.entryPoint.customEntryPoint ?? '', contractTypeId) &&
        hasCep18Amount(tx)
      ) {
        return getTxSignatureRequestCep18Action(tx, accountInfoMap, contractPackage);
      } else if (
        isNftSignatureRequestAction(tx.entryPoint.customEntryPoint ?? '', contractTypeId)
      ) {
        const nftAction = getTxSignatureRequestNFTAction(
          tx,
          accountInfoMap,
          contractPackage,
          collectionContractPackage,
          getNftStandard(contractTypeId) as NftStandard,
        );

        if (!nftAction.isTokenUnknown) {
          return nftAction;
        }
      }

      return getTxSignatureRequestUnknownContractAction(
        tx,
        accountInfoMap,
        contractPackage,
        csprFiatRate,
      );
    }
    default:
      return getTxSignatureRequestUnknownContractAction(
        tx,
        accountInfoMap,
        contractPackage,
        csprFiatRate,
      );
  }
}

const CEP18_AMOUNT_TYPES = [TypeID.U128, TypeID.U256, TypeID.U512];

function hasCep18Amount(tx: Transaction): boolean {
  const amount = tx.args.getByName('amount');

  return !amount || CEP18_AMOUNT_TYPES.includes(amount.type.getTypeID());
}

function callsLatestPackageVersion(tx: Transaction, pinnedIsLatest: boolean): boolean {
  const byPackageHash = tx.target.stored?.id?.byPackageHash;

  if (!byPackageHash) {
    return false;
  }

  return (
    pinnedIsLatest || (byPackageHash.version == null && byPackageHash.protocolVersionMajor == null)
  );
}

function getTxMemo(tx: Transaction): Maybe<string> {
  if (tx?.entryPoint?.type === TransactionEntryPointEnum.Transfer) {
    return tx.args.getByName('id')?.toString() ?? null;
  }

  return null;
}

function getSignaturesCollected(
  tx: Transaction,
  accountInfoMap: Record<string, IAccountInfo> = {},
  rpcAccountInfo: Maybe<StateGetAccountInfo>,
): ISignaturesCollectedInfo[] {
  return tx.approvals
    .map(ap => ap.signer)
    .map<ISignaturesCollectedInfo>(pk => ({
      publicKey: pk.toHex(),
      accountInfo: getAccountInfoFromMap(accountInfoMap, pk.accountHash().toHex(), 'accountHash'),
      weight:
        rpcAccountInfo?.account?.associatedKeys?.find(k =>
          isKeysEqual(k.accountHash.toHex(), pk.accountHash().toHex()),
        )?.weight ?? null,
    }));
}

function isContractSpecificContractCall(tx: Transaction, contractInfo: IContractInfo): boolean {
  if (tx?.entryPoint?.type !== TransactionEntryPointEnum.Custom) {
    return false;
  }

  const storedTargetId = tx.target.stored?.id;
  const contractHash = storedTargetId?.byHash?.toHex();
  const contractPackageHash = storedTargetId?.byPackageHash?.addr?.toHex();

  return (
    (!!contractInfo.contractHash && contractHash === contractInfo.contractHash) ||
    (!!contractInfo.contractPackageHash && contractPackageHash === contractInfo.contractPackageHash)
  );
}
