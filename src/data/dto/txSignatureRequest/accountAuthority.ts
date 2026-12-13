import { EntryPointType, Transaction } from 'casper-js-sdk';

import { ITxSignatureRequestAccountAuthority, ITxSignatureRequestPayment } from '../../../domain';
import { Maybe } from '../../../typings';
import { getEntryPointAuthorityReason } from '../../../utils/casperSdk/entry-point-type';

/** Account authority of `tx` from its payment and its stored target's entry point type. */
export function getTxSignatureRequestAccountAuthority(
  tx: Transaction,
  payment: ITxSignatureRequestPayment,
  targetEntryPointType: Maybe<EntryPointType>,
  isKnownContractCall: boolean,
  targetIsUpgradable: boolean,
): ITxSignatureRequestAccountAuthority[] {
  const reasons: ITxSignatureRequestAccountAuthority[] = [];

  if (payment.kind === 'unknown' && payment.reason === 'customPayment') {
    reasons.push('customPayment');
  }

  if (tx.target.stored && !isKnownContractCall) {
    const reason = getEntryPointAuthorityReason(targetEntryPointType);

    if (reason) {
      reasons.push(reason);
    } else if (targetIsUpgradable) {
      reasons.push('upgradableTarget');
    }
  }

  return reasons;
}
