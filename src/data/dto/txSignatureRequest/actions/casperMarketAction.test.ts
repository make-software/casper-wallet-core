import { Args, CLValue, ContractCallBuilder, KeyAlgorithm, PrivateKey } from 'casper-js-sdk';
import { CSPRMarketContractInfo } from '../../../../domain';
import { getCsprFiatAmount } from '../../common';
import { getTxSignatureRequestCasperMarketAction } from './casperMarketAction';

const SENDER = PrivateKey.generate(KeyAlgorithm.ED25519).publicKey;

const marketCall = (args: Record<string, CLValue>) =>
  new ContractCallBuilder()
    .from(SENDER)
    .byHash(CSPRMarketContractInfo.testnet.contractHash)
    .entryPoint('make_offer')
    .runtimeArgs(Args.fromMap(args))
    .payment(2_500_000_000)
    .chainName('casper-test')
    .build();

const actionOf = (args: Record<string, CLValue>, rate = '0.05') =>
  getTxSignatureRequestCasperMarketAction(marketCall(args), {}, rate, null, null);

const UNKNOWN = {
  amount: 'N/A',
  decimalAmount: 'N/A',
  formattedDecimalAmount: 'N/A',
  fiatAmount: '',
  isAmountUnknown: true,
};

describe('getTxSignatureRequestCasperMarketAction — amount', () => {
  it('shows a U512 amount with its fiat value', () => {
    const action = actionOf({ amount: CLValue.newCLUInt512('1000000000') });

    expect(action).toMatchObject({
      amount: '1000000000',
      fiatAmount: getCsprFiatAmount('1000000000', '0.05'),
      isAmountUnknown: false,
    });
  });

  it('shows a U64 amount as known', () => {
    expect(actionOf({ amount: CLValue.newCLUint64(5) })).toMatchObject({
      amount: '5',
      isAmountUnknown: false,
    });
  });

  it('shows a missing amount as unknown', () => {
    expect(actionOf({})).toMatchObject(UNKNOWN);
  });

  it('shows an amount that is not an unsigned integer as unknown', () => {
    expect(actionOf({ amount: CLValue.newCLString('abc') })).toMatchObject(UNKNOWN);
  });
});
