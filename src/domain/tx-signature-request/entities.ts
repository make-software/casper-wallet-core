import { EntryPointAuthorityReason, IEntity } from '../common';
import {
  AccountKeyType,
  DeployType,
  IAssociatedKeysDeploy,
  IAuctionDeploy,
  ICasperMarketDeploy,
  ICep18Deploy,
  INativeCsprDeploy,
  INftDeploy,
} from '../deploys';
import { Maybe } from '../../typings';
import { IAccountInfo } from '../accountInfo';

export interface ITxSignatureRequest extends IEntity {
  readonly signingKey: string;
  readonly signingKeyType: AccountKeyType;
  readonly signingAccountInfo: Maybe<IAccountInfo>;

  readonly action: ITxSignatureRequestActionUnion;

  readonly senderKey: string;
  readonly senderKeyType: AccountKeyType;
  readonly senderAccountInfo: Maybe<IAccountInfo>;

  readonly chainName: string;
  readonly memo: Maybe<string>;
  readonly txHash: string;
  readonly expires: string;

  readonly paymentAmount: string;
  readonly formattedPaymentAmount: string;
  readonly fiatPaymentAmount: string;
  /**
   * Payment as a known amount or a pricing mode. With a known amount the three strings above are its
   * `amount`, `formattedDecimalAmount` and `fiatAmount`; without one they are `'N/A'`, `'N/A'`, `''`.
   */
  readonly payment: ITxSignatureRequestPayment;
  /**
   * Reasons, in this order, that a stored-contract call or payment code in the request runs with
   * the signer's authority. Session WASM always does and is not listed here; see `action.type`.
   */
  readonly accountAuthority: ITxSignatureRequestAccountAuthority[];

  // PK
  readonly signaturesCollected: ISignaturesCollectedInfo[];

  readonly rawJson: string;
}

export interface ISignaturesCollectedInfo {
  readonly publicKey: string;
  readonly weight: Maybe<number>;
  readonly accountInfo: Maybe<IAccountInfo>;
}

export type ITxSignatureRequestActionType = DeployType | 'WASM' | 'WASM_PROXY';

export type ITxSignatureRequestActionUnion =
  | ITxSignatureRequestNativeCsprAction
  | ITxSignatureRequestCep18Action
  | ITxSignatureRequestNFTAction
  | ITxSignatureRequestCasperMarketAction
  | ITxSignatureRequestAssociatedKeysAction
  | ITxSignatureRequestAuctionAction
  | ITxSignatureRequestUnknownContractAction
  | ITxSignatureRequestWasmAction
  | ITxSignatureRequestWasmProxyAction;

export interface ITxSignatureRequestAction {
  readonly type: ITxSignatureRequestActionType;
}

export interface ITxSignatureRequestNativeCsprAction
  extends
    ITxSignatureRequestAction,
    Pick<
      INativeCsprDeploy,
      | 'recipientKey'
      | 'recipientKeyType'
      | 'recipientAccountInfo'
      | 'decimals'
      | 'symbol'
      | 'amount'
      | 'decimalAmount'
      | 'formattedDecimalAmount'
      | 'fiatAmount'
    > {
  readonly type: 'CSPR_NATIVE';
}

export interface ITxSignatureRequestCep18Action
  extends
    ITxSignatureRequestAction,
    Pick<
      ICep18Deploy,
      | 'recipientKey'
      | 'recipientKeyType'
      | 'recipientAccountInfo'
      | 'decimals'
      | 'symbol'
      | 'fiatAmount'
      | 'contractName'
      | 'iconUrl'
    > {
  readonly entryPoint: string;
  readonly type: 'CEP18';
  /**
   * True when the call carries no readable amount; `amount`, `decimalAmount` and
   * `formattedDecimalAmount` are then `'N/A'` and `fiatAmount` is `''`.
   */
  readonly isAmountUnknown: boolean;
  /** Amount in the token's smallest unit; `'N/A'` when `isAmountUnknown`. */
  readonly amount: string;
  /** `amount` scaled by `decimals`; `'N/A'` when `isAmountUnknown`. */
  readonly decimalAmount: string;
  /** `decimalAmount` formatted for display; `'N/A'` when `isAmountUnknown`. */
  readonly formattedDecimalAmount: string;
  readonly contractPackageHash: Maybe<string>;
  readonly contractHash: Maybe<string>;
  readonly contractLink: Maybe<string>;
  /** Token owner for `transfer_from` and `burn`, as the transaction carries it; otherwise null. */
  readonly ownerKey: Maybe<string>;
  readonly ownerKeyType: Maybe<AccountKeyType>;
  readonly ownerAccountInfo: Maybe<IAccountInfo>;
  /** Arguments the card does not show elsewhere, keyed by argument name. */
  readonly args: Record<string, ITxSignatureRequestArg>;
}

export interface ITxSignatureRequestNFTAction
  extends
    ITxSignatureRequestAction,
    Pick<
      INftDeploy,
      | 'contractName'
      | 'recipientKey'
      | 'recipientKeyType'
      | 'recipientAccountInfo'
      | 'amountOfNFTs'
      | 'nftTokenIds'
      | 'nftTokenUrlsMap'
      | 'collectionHash'
      | 'iconUrl'
    > {
  readonly entryPoint: string;
  readonly type: 'NFT';
  readonly contractPackageHash: Maybe<string>;
  readonly contractHash: Maybe<string>;
  readonly contractLink: Maybe<string>;
  readonly collectionName: Maybe<string>;
  /** Token owner the contract moves the token from, as the transaction carries it; otherwise null. */
  readonly ownerKey: Maybe<string>;
  readonly ownerKeyType: Maybe<AccountKeyType>;
  readonly ownerAccountInfo: Maybe<IAccountInfo>;
  /**
   * True when the entry point is not known for the contract's standard, or its token argument is
   * missing, ambiguous or mistyped; `nftTokenIds` is then empty and `amountOfNFTs` null. A signing
   * request with an unknown token is shown as an unknown contract call instead of an NFT action.
   */
  readonly isTokenUnknown: boolean;
  /** Arguments the card does not show elsewhere, keyed by argument name. */
  readonly args: Record<string, ITxSignatureRequestArg>;
}

export interface ITxSignatureRequestCasperMarketAction
  extends
    ITxSignatureRequestAction,
    Pick<
      ICasperMarketDeploy,
      | 'contractName'
      | 'amountOfNFTs'
      | 'offererHash'
      | 'offererHashType'
      | 'offererAccountInfo'
      | 'collectionHash'
      | 'nftTokenIds'
      | 'nftTokenUrlsMap'
      | 'iconUrl'
      | 'fiatAmount'
    > {
  readonly entryPoint: string;
  readonly type: 'CSPR_MARKET';
  /**
   * True when the call carries no readable amount; `amount`, `decimalAmount` and
   * `formattedDecimalAmount` are then `'N/A'` and `fiatAmount` is `''`.
   */
  readonly isAmountUnknown: boolean;
  /** Amount in motes; `'N/A'` when `isAmountUnknown`. */
  readonly amount: string;
  /** `amount` in CSPR; `'N/A'` when `isAmountUnknown`. */
  readonly decimalAmount: string;
  /** `decimalAmount` formatted for display; `'N/A'` when `isAmountUnknown`. */
  readonly formattedDecimalAmount: string;
  readonly contractPackageHash: Maybe<string>;
  readonly contractHash: Maybe<string>;
  readonly contractLink: Maybe<string>;
  readonly collectionName: Maybe<string>;
}

interface IAssociatedKeyRow {
  /** Account hash, hex without the `account-hash-` prefix. */
  readonly accountHash: string;
  /** Name, logo and CSPR.name the key's owner chose; unverified, so show `accountHash` with them. */
  readonly accountInfo: Maybe<IAccountInfo>;
}

/** A key of the call, unchanged or not, when the sender's account state is unknown. */
export interface IAssociatedKeyUnknown extends IAssociatedKeyRow {
  readonly kind: 'unknown';
  readonly weight: number;
  readonly currentWeight: null;
}

/** A key of the call that is not associated with the sender's account now. */
export interface IAssociatedKeyAdded extends IAssociatedKeyRow {
  readonly kind: 'added';
  readonly weight: number;
  readonly currentWeight: null;
}

/** A key of the call that is associated now; `updated` when the weights differ. */
export interface IAssociatedKeyKept extends IAssociatedKeyRow {
  readonly kind: 'updated' | 'unchanged';
  readonly weight: number;
  readonly currentWeight: number;
}

/** A key associated now and absent from the call; the call may remove it. */
export interface IAssociatedKeyOmitted extends IAssociatedKeyRow {
  readonly kind: 'omitted';
  readonly weight: null;
  readonly currentWeight: number;
}

/** `weight` is set by the call; `currentWeight` is the weight on the sender's account now. */
export type IAssociatedKeyChange =
  IAssociatedKeyUnknown | IAssociatedKeyAdded | IAssociatedKeyKept | IAssociatedKeyOmitted;

export type AssociatedKeyChangeKind = IAssociatedKeyChange['kind'];

export interface IAssociatedKeysThresholdChange<
  CurrentValue extends Maybe<number> = Maybe<number>,
> {
  readonly value: number;
  /** Null when the sender's account state is unknown. */
  readonly currentValue: CurrentValue;
}

/** A decoded `set_associated_keys` call, compared with the sender's account when `isCurrentStateKnown`. */
export type IAssociatedKeysUpdate =
  | {
      /** Keys of the call in call order. */
      readonly keys: readonly IAssociatedKeyUnknown[];
      readonly deploymentThreshold: IAssociatedKeysThresholdChange<null>;
      readonly keyManagementThreshold: IAssociatedKeysThresholdChange<null>;
      /** False when the node did not return the sender's account. */
      readonly isCurrentStateKnown: false;
    }
  | {
      /** Keys of the call in call order, then `omitted` keys in the account's order. */
      readonly keys: readonly Exclude<IAssociatedKeyChange, IAssociatedKeyUnknown>[];
      readonly deploymentThreshold: IAssociatedKeysThresholdChange<number>;
      readonly keyManagementThreshold: IAssociatedKeysThresholdChange<number>;
      readonly isCurrentStateKnown: true;
    };

export interface ITxSignatureRequestAssociatedKeysAction
  extends ITxSignatureRequestAction, Pick<IAssociatedKeysDeploy, 'contractName'> {
  readonly type: 'ASSOCIATED_KEYS';
  readonly contractPackageHash: Maybe<string>;
  readonly contractHash: Maybe<string>;
  readonly contractLink: Maybe<string>;
  readonly entryPoint: string;
  readonly args: Record<string, ITxSignatureRequestArg>;
  /** Null unless the call is `set_associated_keys` with exactly its four typed arguments; show `args` then. */
  readonly keysUpdate: Maybe<IAssociatedKeysUpdate>;
}

export interface IAuctionReservation {
  /** `publicKey`: `delegator` is a public key hex; `purse`: a 32-byte purse address hex. */
  readonly delegatorKind: 'publicKey' | 'purse';
  readonly delegator: string;
  readonly delegatorAccountInfo: Maybe<IAccountInfo>;
  readonly validator: string;
  readonly validatorAccountInfo: Maybe<IAccountInfo>;
  /** Delegation rate in percent for `add_reservations`; null for `cancel_reservations`. */
  readonly delegationRate: Maybe<number>;
}

export interface ITxSignatureRequestAuctionAction
  extends
    ITxSignatureRequestAction,
    Pick<
      IAuctionDeploy,
      | 'contractName'
      | 'fromValidator'
      | 'fromValidatorKeyType'
      | 'fromValidatorAccountInfo'
      | 'toValidator'
      | 'toValidatorKeyType'
      | 'toValidatorAccountInfo'
      | 'decimals'
      | 'symbol'
      | 'amount'
      | 'decimalAmount'
      | 'formattedDecimalAmount'
      | 'fiatAmount'
    > {
  readonly type: 'AUCTION';
  /**
   * Always false today: an entry point with an amount requires a readable one, and an entry point
   * that moves no CSPR has a known `amount` of `'0'` and `fiatAmount` `''`.
   */
  readonly isAmountUnknown: boolean;
  readonly entryPoint: string;
  readonly contractPackageHash: Maybe<string>;
  readonly contractHash: Maybe<string>;
  readonly contractLink: Maybe<string>;
  /** Arguments the card does not show elsewhere, keyed by argument name. */
  readonly args: Record<string, ITxSignatureRequestArg>;
  /** Reservations of `add_reservations` / `cancel_reservations` in call order; otherwise null. */
  readonly reservations: Maybe<IAuctionReservation[]>;
}

export interface ITxSignatureRequestUnknownContractAction extends ITxSignatureRequestAction {
  readonly type: 'UNKNOWN';
  /** `named key: <name>` when `namedKey` is set. */
  readonly contractName: string;
  readonly contractPackageHash: Maybe<string>;
  readonly contractHash: Maybe<string>;
  readonly contractLink: Maybe<string>;
  /** The native entry point's name for a native transaction, otherwise the contract's entry point; see `nativeEntryPoint`. */
  readonly entryPoint: string;
  /** Native entry point name (`Burn`, `Delegate`, …) when the transaction is native; null for a contract call, whatever its entry point is named. */
  readonly nativeEntryPoint: Maybe<string>;
  readonly iconUrl: Maybe<string>;
  readonly args: Record<string, ITxSignatureRequestArg>;
  /** Name of the signer's named key the call targets (`byName` / `byPackageName`); otherwise null. */
  readonly namedKey: Maybe<string>;
  /** Native `Burn` with exactly `amount` (U512) and an optional `source` (URef); otherwise null. `args` still lists every argument. */
  readonly burn: Maybe<ITxSignatureRequestBurn>;
}

export interface ITxSignatureRequestBurn extends Pick<
  INativeCsprDeploy,
  'decimals' | 'symbol' | 'amount' | 'decimalAmount' | 'formattedDecimalAmount' | 'fiatAmount'
> {
  /** Purse the motes are burned from, as the transaction carries it; null means the initiator's main purse. */
  readonly sourcePurse: Maybe<string>;
}

/** Payment of a signing request: a known CSPR amount, or the pricing mode when the transaction fixes no amount. */
export type ITxSignatureRequestPayment =
  | ITxSignatureRequestAmountPayment
  | ITxSignatureRequestFixedPayment
  | ITxSignatureRequestPrepaidPayment
  | ITxSignatureRequestUnknownPayment;

/**
 * Payment limited to a known amount. `amount` (and its decimal, formatted and fiat forms) is the most
 * the signature authorises: `gasLimit × gasPriceMultiplier`. `gasLimit` is in motes at gas price 1.
 */
export interface ITxSignatureRequestAmountPayment extends Pick<
  INativeCsprDeploy,
  'decimals' | 'symbol' | 'amount' | 'decimalAmount' | 'formattedDecimalAmount' | 'fiatAmount'
> {
  readonly kind: 'amount';
  /** Highest gas price the signer accepts, at least 1; a Deploy's header `gas_price`. */
  readonly gasPriceTolerance: number;
  /** `gasPriceTolerance`, or 1 for a TransactionV1 native transfer, which costs a flat fee. */
  readonly gasPriceMultiplier: number;
  readonly gasLimit: string;
}

/** Fixed pricing: the network sets the cost from the transaction's lane; no amount is known in advance. */
export interface ITxSignatureRequestFixedPayment {
  readonly kind: 'fixed';
  readonly gasPriceTolerance: number;
  readonly additionalComputationFactor: number;
}

/** Prepaid pricing: paid in advance, identified by its receipt hash (hex). */
export interface ITxSignatureRequestPrepaidPayment {
  readonly kind: 'prepaid';
  readonly receipt: string;
}

/**
 * Payment whose amount cannot be known. `customPayment`: a Deploy with payment code, or a
 * TransactionV1 with `standard_payment: false`; the payment code decides what it pays.
 * `unreadableAmount`: a missing, mistyped or out-of-range amount or gas price tolerance, no pricing
 * mode set, or a native transfer on a chain other than `casper` and `casper-test`.
 */
export interface ITxSignatureRequestUnknownPayment {
  readonly kind: 'unknown';
  readonly reason: 'customPayment' | 'unreadableAmount';
}

/**
 * Stored-contract calls and payment code that run with the signer's authority, which includes
 * managing its keys. `upgradableTarget`: the target's owner can still change what the call runs.
 * Session WASM always runs with that authority; see `action.type`.
 */
export type ITxSignatureRequestAccountAuthority =
  'customPayment' | EntryPointAuthorityReason | 'upgradableTarget';

export interface ITxSignatureRequestArg {
  type: ITxSignatureRequestArgType;
  value: string | ITxSignatureRequestArg[] | Record<string, ITxSignatureRequestArg>;
  accountInfo?: IAccountInfo;
  link?: string;
}

export type ITxSignatureRequestArgType =
  | 'accountLink'
  | 'uref'
  | 'hash'
  | 'number'
  | 'string'
  | 'timestamp'
  | 'list'
  | 'map'
  | 'singleInner'
  | 'resultOk'
  | 'resultErr'
  | 'tuple';

/** CSPR, in motes and display forms. */
export type ITxSignatureRequestCsprAmount = Pick<
  INativeCsprDeploy,
  'decimals' | 'symbol' | 'amount' | 'decimalAmount' | 'formattedDecimalAmount' | 'fiatAmount'
>;

export interface ITxSignatureRequestWasmAction extends ITxSignatureRequestAction {
  readonly type: 'WASM';
  readonly args: Record<string, ITxSignatureRequestArg>;
  readonly washHash: string;
  /**
   * Most CSPR the code may spend from the signer's main purse: its `amount` argument when U512 or
   * U64, else 0. `null` under custom payment, where the node replaces `amount`.
   */
  readonly spendingLimit: Maybe<ITxSignatureRequestCsprAmount>;
}

export interface ITxSignatureRequestWasmProxyAction extends ITxSignatureRequestAction {
  readonly type: 'WASM_PROXY';
  readonly contractName: string;
  readonly contractPackageHash: Maybe<string>;
  readonly contractHash: Maybe<string>;
  readonly contractLink: Maybe<string>;
  readonly entryPoint: string;
  readonly iconUrl: Maybe<string>;
  /** Arguments the proxy passes to `entryPoint`, decoded from the session's `args` bytes. */
  readonly args: Record<string, ITxSignatureRequestArg>;
  /**
   * Signed session arguments other than the proxy's own (`package_hash`, `contract_package_hash`,
   * `entry_point`, `args`, `attached_value`). They are not passed to `entryPoint`.
   */
  readonly proxyArgs: Record<string, ITxSignatureRequestArg>;
  /** CSPR the proxy attaches to the call, in motes; null when the session has no `attached_value`. */
  readonly attachedValue: Maybe<string>;
  readonly attachedValueDecimal: Maybe<string>;
  readonly formattedAttachedValue: Maybe<string>;
  /** Fiat value of `attachedValue`; `''` when no rate is known, null when there is no `attached_value`. */
  readonly attachedValueFiat: Maybe<string>;
  readonly washHash: string;
}
