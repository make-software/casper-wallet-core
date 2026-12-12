import { AmountDecimal } from '../../../utils/decimal';
import { Transaction, TransactionEntryPointEnum, TypeID } from 'casper-js-sdk';
import {
  CasperNetwork,
  CSPR_COIN,
  ITxSignatureRequestPayment,
  NATIVE_TRANSFER_GAS_LIMIT,
} from '../../../domain';
import { Maybe } from '../../../typings';
import { formatTokenBalance, getDecimalTokenBalance } from '../../../utils';
import { getCsprFiatAmount } from '../common';
import { isUnambiguousTransaction } from './common';

const UNREADABLE: ITxSignatureRequestPayment = { kind: 'unknown', reason: 'unreadableAmount' };

/**
 * Payment of `tx`; never throws. Without standard payment it is unknown (`customPayment`). A
 * Deploy's amount is read exactly from its payment `amount` argument; a native transfer's is the
 * mainnet/testnet transfer cost whatever payment it states, flat for a TransactionV1, and unknown
 * on any other network.
 */
export function getTxSignatureRequestPayment(
  tx: Transaction,
  csprFiatRate: string,
  network: Maybe<CasperNetwork>,
): ITxSignatureRequestPayment {
  if (!isUnambiguousTransaction(tx)) {
    return UNREADABLE;
  }

  const { paymentLimited, fixed, prepaid } = tx.pricingMode;

  if (fixed) {
    return {
      kind: 'fixed',
      gasPriceTolerance: fixed.gasPriceTolerance,
      additionalComputationFactor: fixed.additionalComputationFactor,
    };
  }

  if (prepaid) {
    return { kind: 'prepaid', receipt: prepaid.receipt.toHex() };
  }

  if (!paymentLimited) {
    return UNREADABLE;
  }

  if (!paymentLimited.standardPayment) {
    return { kind: 'unknown', reason: 'customPayment' };
  }

  if (!Number.isInteger(paymentLimited.gasPriceTolerance) || paymentLimited.gasPriceTolerance < 1) {
    return UNREADABLE;
  }

  const deploy = tx.getDeploy();

  if (tx.entryPoint.type === TransactionEntryPointEnum.Transfer && tx.target.native) {
    if (network !== 'mainnet' && network !== 'testnet') {
      return UNREADABLE;
    }

    return amountPayment(
      NATIVE_TRANSFER_GAS_LIMIT,
      paymentLimited.gasPriceTolerance,
      csprFiatRate,
      deploy ? paymentLimited.gasPriceTolerance : 1,
    );
  }

  if (deploy) {
    const amount = deploy.payment.getArgs().getByName('amount');

    return amount?.type.getTypeID() === TypeID.U512
      ? amountPayment(amount.toString(), paymentLimited.gasPriceTolerance, csprFiatRate)
      : UNREADABLE;
  }

  const motes = paymentLimited.paymentAmount;

  return Number.isSafeInteger(motes) && motes >= 0
    ? amountPayment(String(motes), paymentLimited.gasPriceTolerance, csprFiatRate)
    : UNREADABLE;
}

function amountPayment(
  motes: string,
  gasPriceTolerance: number,
  csprFiatRate: string,
  gasPriceMultiplier = gasPriceTolerance,
): ITxSignatureRequestPayment {
  const maxMotes = new AmountDecimal(motes).mul(gasPriceMultiplier).toFixed(0);

  return {
    kind: 'amount',
    amount: motes,
    decimalAmount: getDecimalTokenBalance(motes, CSPR_COIN.decimals),
    formattedDecimalAmount: formatTokenBalance(motes, CSPR_COIN.decimals),
    fiatAmount: getCsprFiatAmount(motes, csprFiatRate),
    decimals: CSPR_COIN.decimals,
    symbol: CSPR_COIN.symbol,
    gasPriceTolerance,
    maxAmount: maxMotes,
    maxDecimalAmount: getDecimalTokenBalance(maxMotes, CSPR_COIN.decimals),
    formattedMaxDecimalAmount: formatTokenBalance(maxMotes, CSPR_COIN.decimals),
    maxFiatAmount: getCsprFiatAmount(maxMotes, csprFiatRate),
  };
}
