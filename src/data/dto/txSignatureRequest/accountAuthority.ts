import { EntryPointType, Transaction } from 'casper-js-sdk';

import { ITxSignatureRequestAccountAuthority, ITxSignatureRequestPayment } from '../../../domain';
import { Maybe } from '../../../typings';

/** Account authority of `tx` from its payment and its stored target's entry point type. */
export function getTxSignatureRequestAccountAuthority(
  tx: Transaction,
  payment: ITxSignatureRequestPayment,
  targetEntryPointType: Maybe<EntryPointType>,
  isKnownContractCall: boolean,
): ITxSignatureRequestAccountAuthority[] {
  const reasons: ITxSignatureRequestAccountAuthority[] = [];

  if (payment.kind === 'unknown' && payment.reason === 'customPayment') {
    reasons.push('customPayment');
  }

  if (tx.target.stored && !isKnownContractCall) {
    if (
      targetEntryPointType === EntryPointType.Caller ||
      targetEntryPointType === EntryPointType.Session
    ) {
      reasons.push('callerEntryPoint');
    } else if (targetEntryPointType == null) {
      reasons.push('unverifiedEntryPoint');
    }
  }

  return reasons;
}
