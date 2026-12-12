import { Conversions, Transaction, TypeID } from 'casper-js-sdk';
import {
  CSPR_COIN,
  IAccountInfo,
  ITxSignatureRequestCsprAmount,
  ITxSignatureRequestWasmAction,
} from '../../../../domain';
import { Maybe } from '../../../../typings';
import { formatTokenBalance, getDecimalTokenBalance } from '../../../../utils';
import { getCsprFiatAmount } from '../../common';
import { getTxSignatureRequestArgs } from './argumentsParser';
import { blake2b } from '@noble/hashes/blake2';

export function getTxSignatureRequestWasmAction(
  tx: Transaction,
  csprFiatRate: string,
  accountInfoMap: Record<string, IAccountInfo> = {},
): ITxSignatureRequestWasmAction {
  return {
    type: 'WASM',
    args: getTxSignatureRequestArgs(tx.args, accountInfoMap, tx.chainName),
    washHash: Conversions.encodeBase16(
      blake2b(tx.target.session?.moduleBytes ?? new Uint8Array(), { dkLen: 32 }),
    ),
    spendingLimit: getSpendingLimit(tx, csprFiatRate),
  };
}

function getSpendingLimit(
  tx: Transaction,
  csprFiatRate: string,
): Maybe<ITxSignatureRequestCsprAmount> {
  if (tx.pricingMode.paymentLimited?.standardPayment === false) {
    return null;
  }

  const amount = tx.args.getByName('amount');
  const typeId = amount?.type.getTypeID();
  const motes =
    amount && (typeId === TypeID.U512 || typeId === TypeID.U64) ? amount.toString() : '0';

  return {
    amount: motes,
    decimalAmount: getDecimalTokenBalance(motes, CSPR_COIN.decimals),
    formattedDecimalAmount: formatTokenBalance(motes, CSPR_COIN.decimals),
    fiatAmount: getCsprFiatAmount(motes, csprFiatRate),
    decimals: CSPR_COIN.decimals,
    symbol: CSPR_COIN.symbol,
  };
}
