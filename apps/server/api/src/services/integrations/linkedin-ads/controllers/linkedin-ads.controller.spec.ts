import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandsService } from '@api/collections/brands/services/brands.service';
import type {
  CredentialsService,
  OAuthCredentialScope,
} from '@api/collections/credentials/services/credentials.service';
import {
  buildPendingOAuthFilter,
  claimedPendingOAuthFilter,
} from '@api/collections/credentials/utils/oauth-verify-claim.util';
import { LinkedInAdsController } from '@api/services/integrations/linkedin-ads/controllers/linkedin-ads.controller';
import type {
  LinkedInAdsAccount,
  LinkedInAdsOAuthTokens,
} from '@api/services/integrations/linkedin-ads/interfaces/linkedin-ads.interface';
import type { LinkedInAdsService } from '@api/services/integrations/linkedin-ads/services/linkedin-ads.service';
import type { LinkedInAdsOAuthService } from '@api/services/integrations/linkedin-ads/services/linkedin-ads-oauth.service';
import {
  CredentialPlatform,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import {
  type HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { isAxiosError } from 'axios';
import type { Request } from 'express';

interface StoredCredential {
  accessToken?: string;
  brandId: string;
  externalId?: string;
  externalName?: string;
  grantedScopes?: string[];
  id: string;
  isConnected: boolean;
  oauthState: string | null;
  organizationId: string;
  platform: string;
  updatedAt: Date;
  userId: string;
}

const ALL_SCOPES = 'r_ads,r_ads_reporting,rw_ads';
const request = {} as Request;
const owner = {
  id: 'user-a',
  organizationId: 'org-a',
  userId: 'user-a',
} as AuthenticatedUser;

function createAccount(id: string, name: string): LinkedInAdsAccount {
  return { currency: 'USD', id, name, status: 'ACTIVE' };
}

/** A credential table, a brand table and a LinkedIn that answers as told. */
function createHarness() {
  const rows: StoredCredential[] = [];
  const linkedIn = {
    accounts: [createAccount('512', 'Second'), createAccount('87', 'First')],
    accountsError: undefined as unknown,
    configurationError: undefined as Error | undefined,
    redeemedCodes: [] as string[],
    tokens: {
      accessToken: 'member-token',
      expiresIn: 3600,
      scope: ALL_SCOPES,
    } as LinkedInAdsOAuthTokens,
  };
  const brands = [
    { id: 'brand-a', isDeleted: false, organizationId: 'org-a' },
    { id: 'brand-gone', isDeleted: true, organizationId: 'org-a' },
    { id: 'brand-b', isDeleted: false, organizationId: 'org-b' },
  ];

  // Understands the same conditions the real lookups send to the database.
  const matches = <T extends object>(row: T, filter: object) =>
    Object.entries(filter).every(([key, condition]) => {
      const value = (row as Record<string, unknown>)[key];
      if (Array.isArray(condition?.in)) {
        return condition.in.includes(value);
      }
      return condition?.gte instanceof Date
        ? (value as Date) >= condition.gte
        : value === condition;
    });

  const findPending = (
    state: string,
    platform: CredentialPlatform,
    scope: OAuthCredentialScope,
  ) => {
    const filter = buildPendingOAuthFilter(state, platform, scope);
    return filter
      ? rows.find((candidate) => matches(candidate, filter))
      : undefined;
  };

  const brandsService = {
    findOne: async (filter: object) =>
      brands.find((brand) => matches(brand, filter)) ?? null,
  } as unknown as BrandsService;

  const credentialsService = {
    beginOAuthForBrand: async (
      brand: { id: string; organizationId: string },
      userId: string,
      platform: CredentialPlatform,
    ) => {
      const credential: StoredCredential = {
        brandId: brand.id,
        id: `credential-${rows.length + 1}`,
        isConnected: false,
        oauthState: `state-${rows.length + 1}`,
        organizationId: brand.organizationId,
        platform,
        updatedAt: new Date(),
        userId,
      };
      rows.push(credential);
      return { credential, state: credential.oauthState };
    },
    claimPendingOAuthCredential: async (
      state: string,
      platform: CredentialPlatform,
      scope: OAuthCredentialScope,
    ) => {
      const filter = buildPendingOAuthFilter(state, platform, scope);
      const row = findPending(state, platform, scope);
      if (filter && row) {
        row.oauthState = claimedPendingOAuthFilter(filter).oauthState;
      }
      return row ?? null;
    },
    connectAccount: async (
      id: string,
      organizationId: string,
      profile: { id: string; name: string },
      connection: Partial<StoredCredential>,
    ) => {
      const row = rows.find((candidate) =>
        matches(candidate, { id, organizationId }),
      );
      if (!row) {
        throw new Error('credential not found');
      }
      return Object.assign(row, connection, {
        externalId: profile.id,
        externalName: profile.name,
        isConnected: true,
      });
    },
    findOne: async (filter: object) =>
      rows.find((row) => matches(row, filter)) ?? null,
    findPendingOAuthCredential: async (
      state: string,
      platform: CredentialPlatform,
      scope: OAuthCredentialScope,
    ) => findPending(state, platform, scope) ?? null,
    patchAll: async (filter: object, patch: Partial<StoredCredential>) => {
      const matched = rows.filter((row) => matches(row, filter));
      for (const row of matched) {
        Object.assign(row, patch);
      }
      return { modifiedCount: matched.length };
    },
  } as unknown as CredentialsService;

  const oauthService = {
    exchangeAuthCodeForAccessToken: async (code: string) => {
      linkedIn.redeemedCodes.push(code);
      return linkedIn.tokens;
    },
    generateAuthUrl: (state: string) =>
      `https://www.linkedin.com/oauth/v2/authorization?state=${state}`,
    requireConfigured: () => {
      if (linkedIn.configurationError) {
        throw linkedIn.configurationError;
      }
    },
  } as unknown as LinkedInAdsOAuthService;

  const adsService = {
    getAdAccounts: async () => {
      if (linkedIn.accountsError) {
        throw linkedIn.accountsError;
      }
      return linkedIn.accounts;
    },
  } as unknown as LinkedInAdsService;

  const controller = new LinkedInAdsController(
    brandsService,
    credentialsService,
    oauthService,
    adsService,
    createMockLogger(),
  );

  return { controller, linkedIn, rows };
}

async function failureOf(call: Promise<unknown>) {
  const error = (await call.then(
    () => {
      throw new Error('expected the call to fail');
    },
    (caught: unknown) => caught,
  )) as HttpException;
  return {
    response: error.getResponse() as { detail?: string; title?: string },
    status: error.getStatus(),
  };
}

describe('LinkedInAdsController', () => {
  beforeEach(() => {
    vi.mocked(isAxiosError).mockImplementation(
      (value: unknown): value is never =>
        (value as { isAxiosError?: boolean } | null)?.isAxiosError === true,
    );
  });

  afterEach(() => {
    vi.mocked(isAxiosError).mockReturnValue(false);
  });

  describe('connect', () => {
    it('answers with the authorization URL of a pending ads connection', async () => {
      const { controller, rows } = createHarness();

      const result = await controller.connect(request, owner, {
        brandId: 'brand-a',
      });

      expect(JSON.stringify(result)).toContain(
        'https://www.linkedin.com/oauth/v2/authorization?state=state-1',
      );
      expect(rows).toEqual([
        expect.objectContaining({
          brandId: 'brand-a',
          isConnected: false,
          organizationId: 'org-a',
          platform: CredentialPlatform.LINKEDIN_ADS,
        }),
      ]);
    });

    it.each([
      ['another organization', 'brand-b', owner],
      ['a deleted brand', 'brand-gone', owner],
      [
        'a brand outside the caller allow-list',
        'brand-a',
        { ...owner, allowedBrandIds: ['brand-c'] } as AuthenticatedUser,
      ],
    ])('refuses %s', async (_label, brandId, user) => {
      const { controller, rows } = createHarness();

      const failure = await failureOf(
        controller.connect(request, user, { brandId }),
      );

      expect(failure.status).toBe(HttpStatus.BAD_REQUEST);
      expect(failure.response.detail).toBe(
        'You do not have access to this brand',
      );
      expect(rows).toEqual([]);
    });

    it('leaves no pending row when the deployment has no LinkedIn app', async () => {
      const { controller, linkedIn, rows } = createHarness();
      linkedIn.configurationError = new ServiceUnavailableException('missing');

      const failure = await failureOf(
        controller.connect(request, owner, { brandId: 'brand-a' }),
      );

      expect(failure.status).toBe(HttpStatus.SERVICE_UNAVAILABLE);
      expect(rows).toEqual([]);
    });
  });

  describe('verify', () => {
    async function createPending() {
      const harness = createHarness();
      await harness.controller.connect(request, owner, { brandId: 'brand-a' });
      const [row] = harness.rows;
      if (!row) {
        throw new Error('no pending row');
      }
      return { ...harness, row };
    }

    it('stores the token on the pending credential, under the lowest account id', async () => {
      const { controller, row } = await createPending();

      const result = await controller.verify(request, owner, {
        code: 'code',
        state: 'state-1',
      });

      expect(row).toMatchObject({
        accessToken: 'member-token',
        accessTokenExpiry: expect.any(Date),
        externalId: '87',
        externalName: 'First',
        isConnected: true,
        organizationId: 'org-a',
      });
      expect(JSON.stringify(result)).not.toContain('member-token');
    });

    it('never redeems a code for another organization', async () => {
      const { controller, linkedIn, row } = await createPending();

      const failure = await failureOf(
        controller.verify(
          request,
          { ...owner, organizationId: 'org-b' } as AuthenticatedUser,
          { code: 'code', state: 'state-1' },
        ),
      );

      expect(failure.status).toBe(HttpStatus.BAD_REQUEST);
      expect(linkedIn.redeemedCodes).toEqual([]);
      expect(row.isConnected).toBe(false);
    });

    it.each([
      ['an approval', { code: 'code', state: 'state-1' }],
      ['a refusal', { error: 'user_cancelled_login', state: 'state-1' }],
      [
        'a refusal with a padded state',
        { error: 'user_cancelled_login', state: ' state-1 ' },
      ],
    ])(
      'leaves the row alone when a key limited to another brand sends %s',
      async (_label, body) => {
        const { controller, linkedIn, row } = await createPending();
        const before = { ...row };

        const failure = await failureOf(
          controller.verify(
            request,
            { ...owner, allowedBrandIds: ['brand-c'] } as AuthenticatedUser,
            body,
          ),
        );

        expect(failure.status).toBe(HttpStatus.BAD_REQUEST);
        expect(linkedIn.redeemedCodes).toEqual([]);
        expect(row).toEqual(before);
      },
    );

    it.each([
      ['organization', { organizationId: 'org-b' }],
      ['user', { id: 'user-b', userId: 'user-b' }],
    ])(
      'leaves the row alone when another %s sends a refusal',
      async (_label, caller) => {
        const { controller, row } = await createPending();
        const before = { ...row };

        const failure = await failureOf(
          controller.verify(
            request,
            { ...owner, ...caller } as AuthenticatedUser,
            { error: 'user_cancelled_login', state: 'state-1' },
          ),
        );

        expect(failure.status).toBe(HttpStatus.BAD_REQUEST);
        expect(row).toEqual(before);
      },
    );

    it.each(['state-1', ' state-1 '])(
      'records the refusal of the person who started it, for state "%s"',
      async (state) => {
        const { controller, row } = await createPending();

        const failure = await failureOf(
          controller.verify(request, owner, {
            error: 'user_cancelled_login',
            state,
          }),
        );

        expect(failure.status).toBe(HttpStatus.BAD_REQUEST);
        expect(row.isConnected).toBe(false);
        expect(row.oauthState).not.toBe('state-1');
      },
    );

    it('hides a settled connection from a key limited to another brand', async () => {
      const { controller } = await createPending();
      const callback = { code: 'code', state: 'state-1' };
      await controller.verify(request, owner, callback);

      const failure = await failureOf(
        controller.verify(
          request,
          { ...owner, allowedBrandIds: ['brand-c'] } as AuthenticatedUser,
          callback,
        ),
      );

      expect(failure.response.detail).toBe('LinkedIn Ads credential not found');
    });

    it('connects for a key limited to the brand of the connection', async () => {
      const { controller, row } = await createPending();

      await controller.verify(
        request,
        { ...owner, allowedBrandIds: ['brand-a'] } as AuthenticatedUser,
        { code: 'code', state: 'state-1' },
      );

      expect(row.isConnected).toBe(true);
    });

    it('refuses a token without the ads permissions', async () => {
      const { controller, linkedIn, row } = await createPending();
      linkedIn.tokens = { ...linkedIn.tokens, scope: 'r_ads' };

      const failure = await failureOf(
        controller.verify(request, owner, { code: 'code', state: 'state-1' }),
      );

      expect(failure.status).toBe(HttpStatus.BAD_REQUEST);
      expect(failure.response.detail).toContain('r_ads_reporting, rw_ads');
      expect(failure.response.detail).toContain('Advertising API');
      expect(row.isConnected).toBe(false);
      expect(row.accessToken).toBeUndefined();
    });

    it('explains a refused account lookup when LinkedIn named no grants', async () => {
      const { controller, linkedIn, row } = await createPending();
      linkedIn.tokens = { accessToken: 'member-token', expiresIn: 3600 };
      linkedIn.accountsError = Object.assign(new Error('forbidden'), {
        isAxiosError: true,
        response: { data: {}, status: 403 },
      });

      const failure = await failureOf(
        controller.verify(request, owner, { code: 'code', state: 'state-1' }),
      );

      expect(failure.response.title).toBe('Missing LinkedIn Ads permissions');
      expect(row.isConnected).toBe(false);
    });

    it('explains an app without the Advertising API product', async () => {
      const { controller, linkedIn, row } = await createPending();

      const failure = await failureOf(
        controller.verify(request, owner, {
          error: 'unauthorized_scope_error',
          state: 'state-1',
        }),
      );

      expect(failure.response.title).toBe('Missing LinkedIn Ads permissions');
      expect(linkedIn.redeemedCodes).toEqual([]);
      // The waiting client sees the connection as failed, not still pending.
      expect(row.oauthState).not.toBe('state-1');
    });

    it('connects nothing for a member without an ad account', async () => {
      const { controller, linkedIn, row } = await createPending();
      linkedIn.accounts = [];

      const failure = await failureOf(
        controller.verify(request, owner, { code: 'code', state: 'state-1' }),
      );

      expect(failure).toMatchObject({
        response: { title: 'No LinkedIn ad account to connect' },
        status: HttpStatus.BAD_REQUEST,
      });
      expect(row.isConnected).toBe(false);
    });

    it.each([{ code: 'code' }, { state: 'state-1' }])(
      'refuses an incomplete callback %j',
      async (body) => {
        const { controller, linkedIn } = await createPending();

        const failure = await failureOf(
          controller.verify(request, owner, body),
        );

        expect(failure.status).toBe(HttpStatus.BAD_REQUEST);
        expect(linkedIn.redeemedCodes).toEqual([]);
      },
    );
  });

  it('is stored under its own database platform', () => {
    expect(toPrismaCredentialPlatform(CredentialPlatform.LINKEDIN_ADS)).toBe(
      'LINKEDIN_ADS',
    );
    expect(toPrismaCredentialPlatform(CredentialPlatform.LINKEDIN)).toBe(
      'LINKEDIN',
    );
  });
});
