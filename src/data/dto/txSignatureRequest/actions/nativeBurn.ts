import { Transaction, TransactionEntryPointEnum, TypeID } from 'casper-js-sdk';
import { CSPR_COIN, ITxSignatureRequestBurn } from '../../../../domain';
import { Maybe } from '../../../../typings';
import { formatTokenBalance, getDecimalTokenBalance } from '../../../../utils';
import { getCsprFiatAmount } from '../../common';

const BURN_ARG_NAMES = ['amount', 'source'];

/** Burn model of a native `Burn` with exactly `amount` (U512) and an optional `source` (URef); otherwise null. */
export function getTxSignatureRequestBurn(
  tx: Transaction,
  csprFiatRate: string,
): Maybe<ITxSignatureRequestBurn> {
  if (tx.entryPoint.type !== TransactionEntryPointEnum.Burn) {
    return null;
  }

  const amount = tx.args.getByName('amount');
  const source = tx.args.getByName('source');

  if (
    ![...tx.args.args.keys()].every(name => BURN_ARG_NAMES.includes(name)) ||
    amount?.type.getTypeID() !== TypeID.U512 ||
    (source && (source.type.getTypeID() !== TypeID.URef || !source.uref))
  ) {
    return null;
  }

  const motes = amount.toString();

  return {
    amount: motes,
    decimalAmount: getDecimalTokenBalance(motes, CSPR_COIN.decimals),
    formattedDecimalAmount: formatTokenBalance(motes, CSPR_COIN.decimals),
    fiatAmount: getCsprFiatAmount(motes, csprFiatRate),
    decimals: CSPR_COIN.decimals,
    symbol: CSPR_COIN.symbol,
    sourcePurse: source?.uref?.toPrefixedString() ?? null,
  };
}
