import { CredentialRefreshRejectedException } from '@api/collections/credentials/credential-refresh-rejected.exception';
import { FacebookService } from '@api/services/integrations/facebook/services/facebook.service';
import { PinterestService } from '@api/services/integrations/pinterest/services/pinterest.service';
import { RedditService } from '@api/services/integrations/reddit/services/reddit.service';
import { SnapchatService } from '@api/services/integrations/snapchat/services/snapchat.service';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const httpError = (status: number, data: unknown) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { data, status },
  });

/** One stored credential that records what a refresh writes to it. */
function buildStore() {
  const row: Row = {
    accessToken: 'stored-access-token',
    id: 'credential-1',
    isConnected: true,
    refreshToken: 'stored-refresh-token',
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  };

  return {
    patch: vi.fn(async (_id: string, update: Row) =>
      Object.assign(row, update),
    ),
    patchIfUnchanged: vi.fn(
      async (_id: string, _org: string, _updatedAt: Date, update: Row) => {
        Object.assign(row, update);
        return true;
      },
    ),
    resolveBrandAccount: vi.fn(async () => ({ ...row })),
    row,
  };
}

const config = { get: vi.fn(() => 'configured') };
const logger = {
  debug: vi.fn(),
  error: vi.fn(),
  log: vi.fn(),
  warn: vi.fn(),
};

type Provider = {
  name: string;
  refused: { data: unknown; status: number }[];
  build: (store: unknown, http: unknown) => () => Promise<unknown>;
  method: 'get' | 'post';
};

const providers: Provider[] = [
  {
    build: (store, http) => {
      const service = new FacebookService(
        config as never,
        store as never,
        logger as never,
        http as never,
      );
      return () => service.refreshToken('organization-1', 'brand-1');
    },
    method: 'get',
    name: 'Facebook',
    refused: [
      { data: { error: { code: 190, type: 'OAuthException' } }, status: 400 },
    ],
  },
  {
    build: (store, http) => {
      const service = new RedditService(
        config as never,
        store as never,
        http as never,
      );
      return () => service.refreshToken('organization-1', 'brand-1');
    },
    method: 'post',
    name: 'Reddit',
    refused: [{ data: { error: 'invalid_grant' }, status: 400 }],
  },
  {
    build: (store, http) => {
      const service = new PinterestService(
        config as never,
        store as never,
        logger as never,
        http as never,
      );
      return () => service.refreshToken('organization-1', 'brand-1');
    },
    method: 'post',
    name: 'Pinterest',
    refused: [
      { data: { error: 'invalid_grant' }, status: 400 },
      { data: { code: 283, message: 'Invalid refresh token.' }, status: 401 },
    ],
  },
  {
    build: (store, http) => {
      const service = new SnapchatService(
        config as never,
        store as never,
        logger as never,
        http as never,
      );
      return () => service.refreshToken('organization-1', 'brand-1');
    },
    method: 'post',
    name: 'Snapchat',
    refused: [{ data: { error: 'invalid_grant' }, status: 400 }],
  },
];

describe.each(providers)('$name token refresh', (provider) => {
  let store: ReturnType<typeof buildStore>;
  const http = { get: vi.fn(), post: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(EncryptionUtil, 'decrypt').mockReturnValue('decrypted-token');
    store = buildStore();
  });

  it.each(provider.refused)(
    'disconnects the account when the grant is refused with $status',
    async ({ data, status }) => {
      http[provider.method].mockReturnValue(
        throwError(() => httpError(status, data)),
      );

      await expect(provider.build(store, http)()).rejects.toBeInstanceOf(
        CredentialRefreshRejectedException,
      );
      expect(store.row.isConnected).toBe(false);
    },
  );

  it.each([429, 500, 503])(
    'keeps the account connected when the provider answers %i',
    async (status) => {
      const failure = httpError(status, { message: 'try again later' });
      http[provider.method].mockReturnValue(throwError(() => failure));

      await expect(provider.build(store, http)()).rejects.toBe(failure);
      expect(store.row.isConnected).toBe(true);
    },
  );

  it('keeps the account connected when the app credentials are rejected', async () => {
    const failure = httpError(401, {
      code: 2,
      error: 'invalid_client',
      message: 'Authentication failed.',
    });
    http[provider.method].mockReturnValue(throwError(() => failure));

    await expect(provider.build(store, http)()).rejects.toBe(failure);
    expect(store.row.isConnected).toBe(true);
  });
});

describe('Reddit token refresh refusal sent with a success status', () => {
  beforeEach(() => {
    vi.spyOn(EncryptionUtil, 'decrypt').mockReturnValue('decrypted-token');
  });

  it('disconnects the account and keeps the stored tokens', async () => {
    const store = buildStore();
    const http = {
      post: vi.fn(() => of({ data: { error: 'invalid_grant' } })),
    };
    const service = new RedditService(
      config as never,
      store as never,
      http as never,
    );

    await expect(
      service.refreshToken('organization-1', 'brand-1'),
    ).rejects.toBeInstanceOf(CredentialRefreshRejectedException);
    expect(store.row).toMatchObject({
      accessToken: 'stored-access-token',
      isConnected: false,
      refreshToken: 'stored-refresh-token',
    });
  });
});
