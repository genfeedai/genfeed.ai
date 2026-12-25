import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { CredentialRefreshTargetMissingException } from '@api/collections/credentials/credential-refresh-rejected.exception';
import type { ConditionalCredentialWriter } from '@api/collections/credentials/credentials.port';
import type { ServerCredentialStore } from '@api/server.dependencies';
import { YoutubeAuthService } from '@api/services/integrations/youtube/services/modules/youtube-auth.service';
import {
  YoutubeOAuth2Util,
  type YoutubeOAuthClient,
} from '@api/shared/utils/youtube-oauth/youtube-oauth.util';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpException, HttpStatus } from '@nestjs/common';

vi.mock('@api/shared/utils/youtube-oauth/youtube-oauth.util', () => ({
  YoutubeOAuth2Util: { createClient: vi.fn() },
}));

const orgId = 'org-1';
const brandId = 'brand-1';
const REFRESH_TOKEN =
  'refresh-token-that-is-definitely-longer-than-fifty-characters-here';

interface CredentialRow {
  accessToken?: string;
  accessTokenExpiry?: Date;
  brandId: string;
  externalId?: string;
  grantedScopes?: string[];
  grantedScopesCapturedAt?: Date;
  id: string;
  isConnected: boolean;
  isDeleted: boolean;
  organizationId: string;
  platform: string;
  refreshToken: string | null;
  updatedAt?: Date;
}

interface GoogleGrant {
  access_token?: string | null;
  expiry_date?: number;
  refresh_token?: string;
  scope?: string;
}

const credential = (overrides: Partial<CredentialRow> = {}): CredentialRow => ({
  brandId,
  id: 'credential-1',
  isConnected: true,
  isDeleted: false,
  organizationId: orgId,
  platform: 'youtube',
  refreshToken: EncryptionUtil.encrypt(REFRESH_TOKEN),
  updatedAt: new Date('2026-12-01T00:00:00Z'),
  ...overrides,
});

/**
 * The brand's YouTube credentials and Google's token endpoint. Google answers
 * a refresh token it knows with the grant stored for it, and fails otherwise
 * with the configured error. Logger warnings are kept.
 */
function setup({
  credentials = [credential()],
  googleError = null as Error | null,
  grants = new Map<string, GoogleGrant>([
    [
      REFRESH_TOKEN,
      {
        access_token: 'new-access-token',
        expiry_date: Date.parse('2026-11-06T14:00:00Z'),
        scope: 'https://www.googleapis.com/auth/youtube.upload',
      },
    ],
  ]),
} = {}) {
  const warnings: { context: unknown; message: string }[] = [];
  const store = {
    patch: async (id: string, patch: Partial<CredentialRow>) => {
      const row = credentials.find((item) => item.id === id);
      if (row) Object.assign(row, patch);
      return row;
    },
    patchIfUnchanged: async (
      id: string,
      organizationId: string,
      expectedUpdatedAt: Date,
      patch: Partial<CredentialRow>,
    ) => {
      const row = credentials.find(
        (item) => item.id === id && item.organizationId === organizationId,
      );
      if (
        !row ||
        new Date(row.updatedAt ?? 0).getTime() !== expectedUpdatedAt.getTime()
      ) {
        return false;
      }
      Object.assign(row, patch, { updatedAt: new Date() });
      return true;
    },
    resolveBrandAccount: async (options: {
      brandId: string;
      credentialId?: string;
      isDisconnectedIncluded?: boolean;
      organizationId: string;
      platform: string;
    }) =>
      credentials.find(
        (row) =>
          row.organizationId === options.organizationId &&
          row.brandId === options.brandId &&
          row.platform === options.platform &&
          !row.isDeleted &&
          (options.isDisconnectedIncluded || row.isConnected) &&
          (!options.credentialId || row.id === options.credentialId),
      ) ?? null,
  };
  vi.mocked(YoutubeOAuth2Util.createClient).mockImplementation(() => {
    const client = {
      credentials: {} as GoogleGrant,
      getAccessToken: async () => {
        if (googleError) throw googleError;
        const grant = grants.get(client.credentials.refresh_token ?? '');
        client.credentials = { ...grant };
        return { res: null, token: grant?.access_token ?? null };
      },
      setCredentials: (creds: GoogleGrant) => {
        client.credentials = { ...client.credentials, ...creds };
      },
    };
    return client as unknown as YoutubeOAuthClient;
  });
  const silent = () => undefined;
  const service = new YoutubeAuthService(
    store as unknown as ServerCredentialStore & ConditionalCredentialWriter,
    createMockLogger({
      error: silent,
      log: silent,
      warn: (message: string, context: unknown) => {
        warnings.push({ context, message });
      },
    }),
    asConfigService({ get: () => 'configured' }),
  );
  return { credentials, service, warnings };
}

describe('YoutubeAuthService.getConnectedChannelId', () => {
  it('names the channel of the given login, only inside its organization', async () => {
    const { service } = setup({
      credentials: [
        credential({ externalId: 'channel-1' }),
        credential({ externalId: 'channel-2', id: 'credential-2' }),
      ],
    });

    await expect(
      service.getConnectedChannelId(orgId, brandId, 'credential-2'),
    ).resolves.toBe('channel-2');
    await expect(
      service.getConnectedChannelId('org-2', brandId, 'credential-2'),
    ).resolves.toBeUndefined();
  });
});

describe('YoutubeAuthService.refreshToken', () => {
  it('returns a client holding the refreshed token and stores it on the credential', async () => {
    const { credentials, service } = setup();

    const client = await service.refreshToken(orgId, brandId);

    expect(client.credentials).toMatchObject({
      access_token: 'new-access-token',
    });
    expect(credentials[0]).toMatchObject({
      accessToken: 'new-access-token',
      accessTokenExpiry: new Date('2026-11-06T14:00:00Z'),
      grantedScopes: ['https://www.googleapis.com/auth/youtube.upload'],
      grantedScopesCapturedAt: expect.any(Date),
      isConnected: true,
      isDeleted: false,
    });
  });

  it('repairs a credential a failed refresh already disconnected', async () => {
    const { credentials, service } = setup({
      credentials: [credential({ isConnected: false })],
    });

    await service.refreshToken(orgId, brandId);

    expect(credentials[0].isConnected).toBe(true);
  });

  it('refreshes the account named by credentialId', async () => {
    // A brand may hold several YouTube channels; token repair addresses the
    // named one instead of whichever happens to be the brand default.
    const { credentials, service } = setup({
      credentials: [credential(), credential({ id: 'credential-2' })],
    });

    await service.refreshToken(orgId, brandId, 'credential-2');

    expect(credentials.map((row) => row.accessToken)).toEqual([
      undefined,
      'new-access-token',
    ]);
  });

  it.each([
    ['no credential', []],
    ['only another organization', [credential({ organizationId: 'org-2' })]],
    ['only a deleted credential', [credential({ isDeleted: true })]],
  ])('fails with %s', async (_name, credentials) => {
    const { service } = setup({ credentials });

    const failure = service.refreshToken(orgId, brandId);

    await expect(failure).rejects.toThrow('Youtube credential not found');
    await expect(failure).rejects.toBeInstanceOf(
      CredentialRefreshTargetMissingException,
    );
  });

  it('disconnects a credential without a refresh token', async () => {
    const { credentials, service } = setup({
      credentials: [credential({ refreshToken: null })],
    });

    await expect(service.refreshToken(orgId, brandId)).rejects.toThrow(
      'Youtube refresh token not found',
    );
    expect(credentials[0].isConnected).toBe(false);
  });

  it('keeps the channel connected when a refresh token cannot be decrypted', async () => {
    const refreshToken = EncryptionUtil.encrypt(REFRESH_TOKEN).replace(
      /^./,
      (first) => (first === '0' ? '1' : '0'),
    );
    const { credentials, service } = setup({
      credentials: [credential({ refreshToken })],
    });

    await expect(service.refreshToken(orgId, brandId)).rejects.toThrow(
      'Could not decrypt the YouTube refresh token',
    );
    expect(credentials[0].isConnected).toBe(true);
    expect(credentials[0]).not.toHaveProperty('accessToken');
  });

  it('stores a rotated refresh token', async () => {
    const { credentials, service } = setup({
      grants: new Map([
        [
          REFRESH_TOKEN,
          {
            access_token: 'new-access',
            expiry_date: Date.parse('2026-11-06T14:00:00Z'),
            refresh_token: 'rotated-refresh-token',
          },
        ],
      ]),
    });

    await service.refreshToken(orgId, brandId);

    expect(credentials[0].refreshToken).toBe('rotated-refresh-token');
  });

  it('answers 401 and disconnects when Google revoked the grant', async () => {
    const invalidGrant = Object.assign(new Error('invalid_grant'), {
      response: { data: { error: 'invalid_grant' } },
    });
    const { credentials, service } = setup({ googleError: invalidGrant });

    const failure = await service
      .refreshToken(orgId, brandId)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(HttpException);
    expect((failure as HttpException).getStatus()).toBe(
      HttpStatus.UNAUTHORIZED,
    );
    expect(credentials[0].isConnected).toBe(false);
  });

  it('keeps the channel connected after a transient refresh failure', async () => {
    const { credentials, service } = setup({
      googleError: new Error('Network timeout'),
    });

    await expect(service.refreshToken(orgId, brandId)).rejects.toThrow(
      'YouTube token refresh failed',
    );
    expect(credentials[0].isConnected).toBe(true);
  });

  it('fails when Google returns no access token', async () => {
    const { credentials, service } = setup({
      grants: new Map([[REFRESH_TOKEN, { access_token: null }]]),
    });

    await expect(service.refreshToken(orgId, brandId)).rejects.toThrow(
      'Failed to obtain access token from refresh',
    );
    expect(credentials[0].isConnected).toBe(true);
    expect(credentials[0]).not.toHaveProperty('accessToken');
  });

  it('warns about a suspiciously short refresh token without logging it', async () => {
    const { service, warnings } = setup({
      credentials: [
        credential({ refreshToken: EncryptionUtil.encrypt('short') }),
      ],
      grants: new Map([['short', { access_token: 'new-access-token' }]]),
    });

    await service.refreshToken(orgId, brandId);

    expect(warnings).toEqual([
      { context: { length: 5 }, message: 'Refresh token seems too short' },
    ]);
  });

  it.each(OUTSIDE_CALLERS)(
    'hands out no client for %s',
    async (_name, caller) => {
      const { service } = setup();
      await expect(
        runWithActionOrigin(caller, () => service.refreshToken(orgId, brandId)),
      ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
    },
  );

  it.each(IN_APP_CALLERS)('returns a client for %s', async (_name, caller) => {
    const { service } = setup();
    await expect(
      runWithActionOrigin(caller, () => service.refreshToken(orgId, brandId)),
    ).resolves.toBeDefined();
  });
});
