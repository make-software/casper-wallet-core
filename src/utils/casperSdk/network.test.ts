import { CasperNetwork } from '../../domain/common/common';
import { getCasperSdkChainName } from './network';

describe('getCasperSdkChainName', () => {
  it.each([
    ['mainnet', 'casper'],
    ['testnet', 'casper-test'],
    ['devnet', 'dev-net'],
    ['integration', 'integration-test'],
  ] as const)('maps %s to %s', (network, chainName) => {
    expect(getCasperSdkChainName(network)).toBe(chainName);
  });

  it.each(['foo', 'toString', '__proto__', 'casper'])('refuses %s', network => {
    expect(() => getCasperSdkChainName(network as CasperNetwork)).toThrow(
      `Unknown Casper network "${network}"`,
    );
  });
});
