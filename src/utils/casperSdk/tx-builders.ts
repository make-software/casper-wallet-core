import {
  AuctionManagerContractHashMap,
  AuctionManagerEntryPoint,
  Deploy,
  makeAuctionManagerDeploy,
  makeAuctionManagerTransaction,
  makeCsprTransferDeploy,
  Transaction,
} from 'casper-js-sdk';
// Type-only: `makeAuctionManager{Deploy,Transaction}` type their `chainName` param as the SDK
// enum, unlike the other three builders (which accept a plain string) — see the cast below.
import type { CasperNetworkName } from 'casper-js-sdk';
import { AuctionManagerEntryPointType } from '../../domain/constants';
import { CasperNetwork } from '../../domain/common';
import { NftStandard } from '../../domain/nfts';
import { getCasperSdkChainName } from './network';
import {
  CSPR_TRANSFER_PAYMENT_MOTES,
  makeCsprTransferTransactionV1,
  parseTransferId,
} from './cspr-transfer';
import { makeCep18TransferDeploy, makeCep18TransferTransaction } from './cep18-transfer';
import {
  makeNftTransferDeploy,
  makeNftTransferTransaction,
  NftStandardToSdkStandardMap,
} from './cep-nft-transfer';

/** Lives here, not in `src/domain/constants` — it value-imports the SDK enum. */
export const AuctionManagerEntryPointMap: Record<
  AuctionManagerEntryPointType,
  | AuctionManagerEntryPoint.delegate
  | AuctionManagerEntryPoint.redelegate
  | AuctionManagerEntryPoint.undelegate
> = {
  DELEGATE: AuctionManagerEntryPoint.delegate,
  UNDELEGATE: AuctionManagerEntryPoint.undelegate,
  REDELEGATE: AuctionManagerEntryPoint.redelegate,
};

export interface IBuiltCasperTransaction {
  transaction: Transaction;
  /**
   * Legacy Deploy for signers that cannot sign TransactionV1 (old Ledger apps). Absent for an
   * auction call on a chain whose auction contract hash the SDK does not know (devnet).
   */
  fallbackDeploy?: Deploy;
}

/** A built transfer: every transfer has a fallback Deploy. */
export interface IBuiltCasperTransfer extends IBuiltCasperTransaction {
  fallbackDeploy: Deploy;
}

export interface IBuildCsprTransferParams {
  network: CasperNetwork;
  senderPublicKeyHex: string;
  recipientPublicKeyHex: string;
  /** Motes. */
  transferAmountMotes: string;
  memo?: string;
  timestamp?: string;
  gasPrice?: number;
}

export const buildCsprTransferTransactions = (
  {
    network,
    senderPublicKeyHex,
    recipientPublicKeyHex,
    transferAmountMotes,
    memo,
    timestamp,
    gasPrice = 1,
  }: IBuildCsprTransferParams,
  casperNetworkApiVersion: string,
): IBuiltCasperTransfer => {
  const chainName = getCasperSdkChainName(network);
  const transferId = parseTransferId(memo);
  const resolvedTimestamp = timestamp ?? new Date().toISOString();
  const deployParams = {
    chainName,
    memo: transferId,
    recipientPublicKeyHex,
    senderPublicKeyHex,
    transferAmount: transferAmountMotes,
    timestamp: resolvedTimestamp,
    gasPrice,
  };

  // required for old Ledger apps
  const fallbackDeploy = makeCsprTransferDeploy(deployParams);
  const transaction = casperNetworkApiVersion.startsWith('2.')
    ? makeCsprTransferTransactionV1({
        chainName,
        senderPublicKeyHex,
        recipientPublicKeyHex,
        transferAmount: transferAmountMotes,
        paymentAmount: CSPR_TRANSFER_PAYMENT_MOTES,
        transferId,
        timestamp: resolvedTimestamp,
        gasPrice,
      })
    : Transaction.fromDeploy(makeCsprTransferDeploy(deployParams));

  return { transaction, fallbackDeploy };
};

export interface IBuildCep18TransferParams {
  network: CasperNetwork;
  contractPackageHash: string;
  senderPublicKeyHex: string;
  recipientPublicKeyHex: string;
  /** Motes (token's own decimals). */
  transferAmountMotes: string;
  /** Motes (CSPR). */
  paymentAmountMotes: string;
  timestamp?: string;
  gasPrice?: number;
  contractVersion?: number;
  protocolVersionMajor?: number;
}

export const buildCep18TransferTransactions = (
  {
    network,
    contractPackageHash,
    senderPublicKeyHex,
    recipientPublicKeyHex,
    transferAmountMotes,
    paymentAmountMotes,
    timestamp,
    gasPrice = 1,
    contractVersion,
    protocolVersionMajor,
  }: IBuildCep18TransferParams,
  casperNetworkApiVersion: string,
): IBuiltCasperTransfer => {
  const chainName = getCasperSdkChainName(network);
  const resolvedTimestamp = timestamp ?? new Date().toISOString();
  const deployParams = {
    chainName,
    contractPackageHash,
    paymentAmount: paymentAmountMotes,
    recipientPublicKeyHex,
    senderPublicKeyHex,
    transferAmount: transferAmountMotes,
    timestamp: resolvedTimestamp,
    gasPrice,
    contractVersion,
  };

  const transaction = makeCep18TransferTransaction({
    ...deployParams,
    casperNetworkApiVersion,
    protocolVersionMajor,
  });

  // required for old Ledger apps
  const fallbackDeploy = makeCep18TransferDeploy(deployParams);

  return { transaction, fallbackDeploy };
};

export interface IBuildNftTransferParams {
  network: CasperNetwork;
  contractPackageHash: string;
  nftStandard: NftStandard;
  senderPublicKeyHex: string;
  recipientPublicKeyHex: string;
  /** Motes (CSPR). */
  paymentAmountMotes: string;
  tokenId?: string;
  tokenHash?: string;
  timestamp?: string;
  gasPrice?: number;
  contractVersion?: number;
  protocolVersionMajor?: number;
}

export const buildNftTransferTransactions = (
  {
    network,
    contractPackageHash,
    nftStandard,
    senderPublicKeyHex,
    recipientPublicKeyHex,
    paymentAmountMotes,
    tokenId,
    tokenHash,
    timestamp,
    gasPrice = 1,
    contractVersion,
    protocolVersionMajor,
  }: IBuildNftTransferParams,
  casperNetworkApiVersion: string,
): IBuiltCasperTransfer => {
  const chainName = getCasperSdkChainName(network);
  const resolvedTimestamp = timestamp ?? new Date().toISOString();
  const deployParams = {
    chainName,
    contractPackageHash,
    nftStandard: NftStandardToSdkStandardMap[nftStandard],
    paymentAmount: paymentAmountMotes,
    recipientPublicKeyHex,
    senderPublicKeyHex,
    tokenId,
    tokenHash,
    timestamp: resolvedTimestamp,
    gasPrice,
    contractVersion,
  };

  const transaction = makeNftTransferTransaction({
    ...deployParams,
    casperNetworkApiVersion,
    protocolVersionMajor,
  });

  // required for old Ledger apps
  const fallbackDeploy = makeNftTransferDeploy(deployParams);

  return { transaction, fallbackDeploy };
};

export interface IBuildAuctionManagerParams {
  network: CasperNetwork;
  entryPoint: AuctionManagerEntryPointType;
  delegatorPublicKeyHex: string;
  validatorPublicKeyHex: string;
  newValidatorPublicKeyHex?: string;
  /** Motes (CSPR). */
  amountMotes: string;
  /** Motes (CSPR). */
  paymentAmountMotes: string;
  timestamp?: string;
  gasPrice?: number;
}

export const buildAuctionManagerTransactions = (
  {
    network,
    entryPoint,
    delegatorPublicKeyHex,
    validatorPublicKeyHex,
    newValidatorPublicKeyHex,
    amountMotes,
    paymentAmountMotes,
    timestamp,
    gasPrice = 1,
  }: IBuildAuctionManagerParams,
  casperNetworkApiVersion: string,
): IBuiltCasperTransaction => {
  const chainName = getCasperSdkChainName(network);
  const contractEntryPoint = AuctionManagerEntryPointMap[entryPoint];
  const isRedelegate = entryPoint === 'REDELEGATE';

  if (isRedelegate && !newValidatorPublicKeyHex) {
    throw new Error('Missing newValidatorPublicKeyHex param');
  }

  const resolvedTimestamp = timestamp ?? new Date().toISOString();
  const auctionParams = {
    amount: amountMotes,
    paymentAmount: paymentAmountMotes,
    chainName: chainName as CasperNetworkName,
    contractEntryPoint,
    delegatorPublicKeyHex,
    validatorPublicKeyHex,
    newValidatorPublicKeyHex: isRedelegate ? newValidatorPublicKeyHex : undefined,
    timestamp: resolvedTimestamp,
    gasPrice,
  };

  // required for old Ledger apps
  const fallbackDeploy = AuctionManagerContractHashMap[chainName as CasperNetworkName]
    ? makeAuctionManagerDeploy(auctionParams)
    : undefined;
  const transaction = casperNetworkApiVersion.startsWith('2.')
    ? makeAuctionManagerTransaction({ ...auctionParams, casperNetworkApiVersion })
    : Transaction.fromDeploy(makeAuctionManagerDeploy(auctionParams));

  return { transaction, fallbackDeploy };
};
