import { Transaction, TypeID } from 'casper-js-sdk';
import { CSPR_COIN, ITxSignatureRequestPayment } from '../../../domain';
import { formatTokenBalance, getDecimalTokenBalance } from '../../../utils';
import { getCsprFiatAmount } from '../common';

const UNREADABLE: ITxSignatureRequestPayment = { kind: 'unknown', reason: 'unreadableAmount' };

/** Payment of `tx`; never throws. A Deploy's amount is read exactly from its payment `amount` argument. */
export function getTxSignatureRequestPayment(
  tx: Transaction,
  csprFiatRate: string,
): ITxSignatureRequestPayment {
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

  const deploy = tx.getDeploy();

  if (deploy) {
    if (!paymentLimited.standardPayment) {
      return { kind: 'unknown', reason: 'customPayment' };
    }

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
): ITxSignatureRequestPayment {
  return {
    kind: 'amount',
    amount: motes,
    decimalAmount: getDecimalTokenBalance(motes, CSPR_COIN.decimals),
    formattedDecimalAmount: formatTokenBalance(motes, CSPR_COIN.decimals),
    fiatAmount: getCsprFiatAmount(motes, csprFiatRate),
    decimals: CSPR_COIN.decimals,
    symbol: CSPR_COIN.symbol,
    gasPriceTolerance,
  };
}
