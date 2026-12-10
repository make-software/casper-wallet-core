import { AccountsInfoDto } from './accountInfo';
import { makeAccountsInfoResponse } from '../../__test-utils__';
import { CasperLiveUrl } from '../../domain';
import { getAccountHashFromPublicKey } from '../../utils/casperSdk/accountHash';

const MATCHING_PK = '0106956df3aba7115e28271d053205ec7f33cab259f8e2da2f38150f0ece65a2a8';
const MATCHING_HASH = getAccountHashFromPublicKey(MATCHING_PK);
const OTHER_PK = `01${'ab'.repeat(32)}`;

describe('AccountsInfoDto', () => {
  describe('fromGetAccountsInfoResponse', () => {
    it('builds a DTO with name, branding, csprName, explorerLink', () => {
      const dto = AccountsInfoDto.fromGetAccountsInfoResponse(
        'mainnet',
        makeAccountsInfoResponse({ public_key: MATCHING_PK, account_hash: MATCHING_HASH }),
      );

      expect(dto.publicKey).toBeTruthy();
      expect(dto.accountHash).toBeTruthy();
      expect(dto.name).toBe('Alice');
      expect(dto.brandingLogo).toBe('https://example.com/logo.png');
      expect(dto.csprName).toBe('alice.cspr');
      expect(dto.csprNameExpiresAt).toBeNull();
      expect(dto.explorerLink).toContain(CasperLiveUrl.mainnet);
    });

    it('falls back to centralized_account_info when account_info is missing', () => {
      const dto = AccountsInfoDto.fromGetAccountsInfoResponse(
        'mainnet',
        makeAccountsInfoResponse({
          account_info: undefined,
          centralized_account_info: {
            account_hash: 'a',
            avatar_url: 'https://cdn/avatar.png',
            name: 'CentralAlice',
            url: null,
          },
        }),
      );

      expect(dto.name).toBe('CentralAlice');
      expect(dto.brandingLogo).toBe('https://cdn/avatar.png');
    });

    it('drops a public key that does not hash to the account hash', () => {
      const dto = AccountsInfoDto.fromGetAccountsInfoResponse(
        'mainnet',
        makeAccountsInfoResponse({ public_key: MATCHING_PK, account_hash: 'b'.repeat(64) }),
      );

      expect(dto.publicKey).toBe('');
      expect(dto.accountHash).toBe('b'.repeat(64));
      expect(dto.name).toBe('Alice');
      expect(dto.explorerLink).toContain('b'.repeat(64));
    });

    it('drops a malformed public key', () => {
      const dto = AccountsInfoDto.fromGetAccountsInfoResponse(
        'mainnet',
        makeAccountsInfoResponse({ public_key: '0202aa', account_hash: MATCHING_HASH }),
      );

      expect(dto.publicKey).toBe('');
    });

    it('keeps a public key that hashes to the account hash, whatever its case or prefix', () => {
      const dto = AccountsInfoDto.fromGetAccountsInfoResponse(
        'mainnet',
        makeAccountsInfoResponse({
          public_key: MATCHING_PK,
          account_hash: `account-hash-${MATCHING_HASH.toUpperCase()}`,
        }),
      );

      expect(dto.publicKey).toBe(MATCHING_PK);
    });

    it('returns empty defaults when input is missing', () => {
      const dto = AccountsInfoDto.fromGetAccountsInfoResponse('mainnet');
      expect(dto.publicKey).toBe('');
      expect(dto.accountHash).toBe('');
      expect(dto.name).toBe('');
      expect(dto.brandingLogo).toBeNull();
      expect(dto.csprName).toBeNull();
      expect(dto.csprNameExpiresAt).toBeNull();
    });
  });

  describe('fromCsprNameResolution', () => {
    it('builds a DTO from a cspr-name resolution response', () => {
      const dto = AccountsInfoDto.fromCsprNameResolution('testnet', {
        resolved_public_key: MATCHING_PK,
        resolved_hash: MATCHING_HASH,
        name: 'bob.cspr',
        account_info: {
          info: { owner: { name: 'Bob', branding: { logo: { svg: 'svg-url' } } } },
        } as never,
        centralized_account_info: null,
        expires_at: '2099-01-01T00:00:00.000Z',
      });

      expect(dto.publicKey).toBe(MATCHING_PK);
      expect(dto.csprName).toBe('bob.cspr');
      expect(dto.csprNameExpiresAt).toBe('2099-01-01T00:00:00.000Z');
      expect(dto.brandingLogo).toBe('svg-url');
    });

    it('drops a resolved public key that does not hash to resolved_hash', () => {
      const dto = AccountsInfoDto.fromCsprNameResolution('testnet', {
        resolved_public_key: MATCHING_PK,
        resolved_hash: 'b'.repeat(64),
        name: 'bob.cspr',
        account_info: null,
        centralized_account_info: null,
        expires_at: '2099-01-01T00:00:00.000Z',
      } as never);

      expect(dto.publicKey).toBe('');
      expect(dto.accountHash).toBe('b'.repeat(64));
    });
  });

  describe('fromTransactionFeedCaller', () => {
    it('builds a DTO for a feed item caller', () => {
      const dto = AccountsInfoDto.fromTransactionFeedCaller('mainnet', {
        caller_public_key: MATCHING_PK,
        caller_hash: MATCHING_HASH,
        caller_cspr_name: 'caller.cspr',
        account_info: { info: { owner: { name: 'Caller' } } },
      } as never);

      expect(dto.publicKey).toBe(MATCHING_PK);
      expect(dto.name).toBe('Caller');
      expect(dto.csprName).toBe('caller.cspr');
      expect(dto.csprNameExpiresAt).toBeNull();
    });

    it('drops a caller public key that does not hash to caller_hash', () => {
      const dto = AccountsInfoDto.fromTransactionFeedCaller('mainnet', {
        caller_public_key: MATCHING_PK,
        caller_hash: 'd'.repeat(64),
      } as never);

      expect(dto.publicKey).toBe('');
      expect(dto.accountHash).toBe('d'.repeat(64));
    });
  });

  describe('fromTransactionActionResults', () => {
    it('returns from/to pair', () => {
      const [from, to] = AccountsInfoDto.fromTransactionActionResults('mainnet', {
        from_public_key: MATCHING_PK,
        to_public_key: OTHER_PK,
        from_hash: MATCHING_HASH,
        to_hash: 'to-hash',
      } as never);

      expect(from.publicKey).toBe(MATCHING_PK);
      expect(to.publicKey).toBe('');
      expect(from.accountHash).toBe(MATCHING_HASH);
      expect(to.accountHash).toBe('to-hash');
      expect(from.csprNameExpiresAt).toBeNull();
      expect(to.csprNameExpiresAt).toBeNull();
    });
  });
});
