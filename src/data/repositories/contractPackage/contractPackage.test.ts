import { ContractPackageRepository } from './index';
import { createMockHttpProvider, makeContractPackageResponse } from '../../../__test-utils__';
import { CasperWalletApiByNetworkUrl, ContractPackageError } from '../../../domain';

describe('ContractPackageRepository', () => {
  it('returns ContractPackageDto on success', async () => {
    const http = createMockHttpProvider();
    http.get.mockResolvedValueOnce({ data: makeContractPackageResponse() });
    const repo = new ContractPackageRepository(http, CasperWalletApiByNetworkUrl);

    const out = await repo.getContractPackage({
      contractPackageHash: makeContractPackageResponse().contract_package_hash,
      network: 'mainnet',
    });
    expect(out!.symbol).toBe('PKG');
    expect(out!.decimals).toBe(18);
  });

  it('returns null when API responds with no data', async () => {
    const http = createMockHttpProvider();
    http.get.mockResolvedValueOnce({});
    const repo = new ContractPackageRepository(http, CasperWalletApiByNetworkUrl);

    expect(
      await repo.getContractPackage({ contractPackageHash: 'cph', network: 'mainnet' }),
    ).toBeNull();
  });

  it('returns null when the API answers for a different package hash', async () => {
    const http = createMockHttpProvider();
    http.get.mockResolvedValueOnce({
      data: makeContractPackageResponse({ contract_package_hash: 'cd'.repeat(32) }),
    });
    const repo = new ContractPackageRepository(http, CasperWalletApiByNetworkUrl);

    expect(
      await repo.getContractPackage({ contractPackageHash: 'ab'.repeat(32), network: 'mainnet' }),
    ).toBeNull();
  });

  it('accepts the requested package hash in a different case or with a hash- prefix', async () => {
    const http = createMockHttpProvider();
    http.get.mockResolvedValueOnce({
      data: makeContractPackageResponse({ contract_package_hash: 'AB'.repeat(32) }),
    });
    const repo = new ContractPackageRepository(http, CasperWalletApiByNetworkUrl);

    const out = await repo.getContractPackage({
      contractPackageHash: `hash-${'ab'.repeat(32)}`,
      network: 'mainnet',
    });
    expect(out!.symbol).toBe('PKG');
  });

  it('wraps unknown errors in ContractPackageError', async () => {
    const http = createMockHttpProvider();
    http.get.mockRejectedValueOnce(new Error('boom'));
    const repo = new ContractPackageRepository(http, CasperWalletApiByNetworkUrl);

    await expect(
      repo.getContractPackage({ contractPackageHash: 'cph', network: 'mainnet' }),
    ).rejects.toBeInstanceOf(ContractPackageError);
  });
});
