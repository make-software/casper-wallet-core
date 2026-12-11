import { CLTypeList, CLValue, Transaction, TransactionEntryPointEnum, TypeID } from 'casper-js-sdk';
import {
  CSPR_COIN,
  IAccountInfo,
  IAuctionReservation,
  IContractPackage,
  ITxSignatureRequestAuctionAction,
} from '../../../../domain';
import { Maybe } from '../../../../typings';
import { deriveKeyType, getAccountInfoFromMap, getCsprFiatAmount } from '../../common';
import { formatTokenBalance, getDecimalTokenBalance } from '../../../../utils';
import { getContractInfo } from '../common';
import { getTxSignatureRequestArgs } from './argumentsParser';
import {
  decodeDelegatorKinds,
  decodeReservations,
  type IDecodedDelegator,
} from './auctionReservations';

type AuctionArgKind = 'publicKey' | 'u512' | 'u64' | 'u32' | 'u8' | 'anyList';

const TO_SENDER = 'sender';

interface AuctionEntryPointSpec {
  readonly required: Record<string, AuctionArgKind>;
  readonly optional?: Record<string, AuctionArgKind>;
  readonly fromValidator?: string;
  readonly toValidator?: string;
  readonly amount?: string;
  readonly reservations?: 'reservations' | 'delegators';
}

const AUCTION_ENTRY_POINTS: Record<string, AuctionEntryPointSpec> = {
  delegate: {
    required: { delegator: 'publicKey', validator: 'publicKey', amount: 'u512' },
    toValidator: 'validator',
    amount: 'amount',
  },
  undelegate: {
    required: { delegator: 'publicKey', validator: 'publicKey', amount: 'u512' },
    fromValidator: 'validator',
    toValidator: TO_SENDER,
    amount: 'amount',
  },
  redelegate: {
    required: {
      delegator: 'publicKey',
      validator: 'publicKey',
      amount: 'u512',
      new_validator: 'publicKey',
    },
    fromValidator: 'validator',
    toValidator: 'new_validator',
    amount: 'amount',
  },
  add_bid: {
    required: { public_key: 'publicKey', amount: 'u512', delegation_rate: 'u8' },
    optional: {
      minimum_delegation_amount: 'u64',
      maximum_delegation_amount: 'u64',
      reserved_slots: 'u32',
    },
    toValidator: 'public_key',
    amount: 'amount',
  },
  withdraw_bid: {
    required: { public_key: 'publicKey', amount: 'u512' },
    toValidator: 'public_key',
    amount: 'amount',
  },
  activate_bid: { required: { validator: 'publicKey' }, toValidator: 'validator' },
  change_bid_public_key: {
    required: { public_key: 'publicKey', new_public_key: 'publicKey' },
    fromValidator: 'public_key',
    toValidator: 'new_public_key',
  },
  add_reservations: { required: { reservations: 'anyList' }, reservations: 'reservations' },
  cancel_reservations: {
    required: { validator: 'publicKey', delegators: 'anyList' },
    toValidator: 'validator',
    reservations: 'delegators',
  },
};

const NATIVE_AUCTION_ENTRY_POINTS: Partial<Record<TransactionEntryPointEnum, string>> = {
  [TransactionEntryPointEnum.AddBid]: 'add_bid',
  [TransactionEntryPointEnum.WithdrawBid]: 'withdraw_bid',
  [TransactionEntryPointEnum.Delegate]: 'delegate',
  [TransactionEntryPointEnum.Undelegate]: 'undelegate',
  [TransactionEntryPointEnum.Redelegate]: 'redelegate',
  [TransactionEntryPointEnum.ActivateBid]: 'activate_bid',
  [TransactionEntryPointEnum.ChangeBidPublicKey]: 'change_bid_public_key',
  [TransactionEntryPointEnum.AddReservations]: 'add_reservations',
  [TransactionEntryPointEnum.CancelReservations]: 'cancel_reservations',
};

/** Null when the call does not match its entry point's argument table; show it as an unknown contract call. */
export function getTxSignatureRequestAuctionAction(
  tx: Transaction,
  accountInfoMap: Record<string, IAccountInfo> = {},
  csprFiatRate: string,
  senderPublicKeyHex: string,
  contractPackage: Maybe<IContractPackage>,
): Maybe<ITxSignatureRequestAuctionAction> {
  const isCustom = tx.entryPoint.type === TransactionEntryPointEnum.Custom;
  const entryPoint = isCustom ? (tx.entryPoint.customEntryPoint ?? '') : tx.entryPoint.type;
  const tableName = isCustom ? entryPoint : NATIVE_AUCTION_ENTRY_POINTS[tx.entryPoint.type];
  const spec =
    tableName && Object.prototype.hasOwnProperty.call(AUCTION_ENTRY_POINTS, tableName)
      ? AUCTION_ENTRY_POINTS[tableName]
      : null;

  if (!spec || !matchesSpec(tx, spec)) {
    return null;
  }

  const reservations = spec.reservations
    ? getReservations(tx, spec.reservations, accountInfoMap)
    : null;

  if (spec.reservations && !reservations) {
    return null;
  }

  const fromValidator = spec.fromValidator ? publicKeyHex(tx, spec.fromValidator) : null;
  const toValidator =
    spec.toValidator === TO_SENDER
      ? senderPublicKeyHex
      : spec.toValidator
        ? publicKeyHex(tx, spec.toValidator)
        : null;
  const amount = spec.amount ? (tx.args.getByName(spec.amount)?.toString() ?? '0') : '0';
  const consumed = new Set(
    [spec.fromValidator, spec.toValidator, spec.amount, spec.reservations].filter(
      (name): name is string => !!name && name !== TO_SENDER,
    ),
  );

  const fromValidatorKeyType = deriveKeyType(fromValidator);
  const fromValidatorAccountInfo = getAccountInfoFromMap(
    accountInfoMap,
    fromValidator,
    fromValidatorKeyType,
  );
  const toValidatorKeyType = deriveKeyType(toValidator);
  const toValidatorAccountInfo = getAccountInfoFromMap(
    accountInfoMap,
    toValidator,
    toValidatorKeyType,
  );

  return {
    type: 'AUCTION',
    entryPoint,
    amount,
    decimalAmount: getDecimalTokenBalance(amount, CSPR_COIN.decimals),
    formattedDecimalAmount: formatTokenBalance(amount, CSPR_COIN.decimals),
    fiatAmount: getCsprFiatAmount(amount, csprFiatRate),
    decimals: CSPR_COIN.decimals,
    symbol: CSPR_COIN.symbol,

    fromValidatorAccountInfo,
    fromValidator: fromValidatorAccountInfo?.publicKey || fromValidator,
    fromValidatorKeyType: fromValidatorAccountInfo?.publicKey ? 'publicKey' : fromValidatorKeyType,

    toValidatorAccountInfo,
    toValidator: toValidatorAccountInfo?.publicKey || toValidator,
    toValidatorKeyType: toValidatorAccountInfo?.publicKey ? 'publicKey' : toValidatorKeyType,

    ...getContractInfo(tx, contractPackage),
    args: Object.fromEntries(
      Object.entries(getTxSignatureRequestArgs(tx.args, accountInfoMap, tx.chainName)).filter(
        ([name]) => !consumed.has(name),
      ),
    ),
    reservations,
  };
}

function matchesSpec(tx: Transaction, spec: AuctionEntryPointSpec): boolean {
  return (
    Object.entries(spec.required).every(([name, kind]) => hasKind(tx.args.getByName(name), kind)) &&
    Object.entries(spec.optional ?? {}).every(([name, kind]) => {
      const value = tx.args.getByName(name);
      return !value || hasKind(value, kind);
    })
  );
}

const ARG_TYPE_IDS: Record<Exclude<AuctionArgKind, 'anyList'>, TypeID> = {
  publicKey: TypeID.PublicKey,
  u512: TypeID.U512,
  u64: TypeID.U64,
  u32: TypeID.U32,
  u8: TypeID.U8,
};

function hasKind(value: CLValue | undefined, kind: AuctionArgKind): boolean {
  if (!value) {
    return false;
  }

  if (kind === 'anyList') {
    return value.type instanceof CLTypeList && value.type.elementsType.getTypeID() === TypeID.Any;
  }

  return (
    value.type.getTypeID() === ARG_TYPE_IDS[kind] && (kind !== 'publicKey' || !!value.publicKey)
  );
}

function publicKeyHex(tx: Transaction, name: string): Maybe<string> {
  return tx.args.getByName(name)?.publicKey?.toHex() ?? null;
}

function getReservations(
  tx: Transaction,
  argName: 'reservations' | 'delegators',
  accountInfoMap: Record<string, IAccountInfo>,
): Maybe<IAuctionReservation[]> {
  try {
    const bytes = tx.args.getByName(argName)?.bytes();

    if (!bytes) {
      return null;
    }

    if (argName === 'reservations') {
      return (
        decodeReservations(bytes)?.map(row =>
          toReservation(row.delegator, row.validator, row.delegationRate, accountInfoMap),
        ) ?? null
      );
    }

    const validator = publicKeyHex(tx, 'validator');

    return validator
      ? (decodeDelegatorKinds(bytes)?.map(delegator =>
          toReservation(delegator, validator, null, accountInfoMap),
        ) ?? null)
      : null;
  } catch {
    return null;
  }
}

function toReservation(
  delegator: IDecodedDelegator,
  validator: string,
  delegationRate: Maybe<number>,
  accountInfoMap: Record<string, IAccountInfo>,
): IAuctionReservation {
  return {
    delegatorKind: delegator.kind,
    delegator: delegator.value,
    delegatorAccountInfo:
      delegator.kind === 'publicKey'
        ? getAccountInfoFromMap(accountInfoMap, delegator.value, 'publicKey')
        : null,
    validator,
    validatorAccountInfo: getAccountInfoFromMap(accountInfoMap, validator, 'publicKey'),
    delegationRate,
  };
}
