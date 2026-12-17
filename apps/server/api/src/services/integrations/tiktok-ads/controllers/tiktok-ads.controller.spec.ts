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
import { TikTokAdsController } from '@api/services/integrations/tiktok-ads/controllers/tiktok-ads.controller';
import type { TikTokAdAccount } from '@api/services/integrations/tiktok-ads/interfaces/tiktok-ads.interface';
import type { TikTokAdsService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads.service';
import type { TikTokAdsOAuthService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads-oauth.service';
import { TikTokAdsApiError } from '@api/services/integrations/tiktok-ads/utils/tiktok-ads-authorization.error';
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
import type { Request } from 'express';

interface StoredCredential {
  accessToken?: string;
  brandId: string;
  externalId?: string;
  externalName?: string;
  id: string;
  isConnected: boolean;
  oauthState: string | null;
  organizationId: string;
  platform: string;
  updatedAt: Date;
  userId: string;
}

// Both lie past the integers a number holds exactly.
const FIRST_ID = '7000000000000000001';
const SECOND_ID = '7000000000000000002';
const request = {} as Request;
const owner = {
  id: 'user-a',
  organizationId: 'org-a',
  userId: 'user-a',
} as AuthenticatedUser;

function createAccount(
  advertiserId: string,
  advertiserName: string,
): TikTokAdAccount {
  return { advertiserId, advertiserName } as TikTokAdAccount;
}

/** A credential table, a brand table and a TikTok that answers as told. */
function createHarness() {
  const rows: StoredCredential[] = [];
  const tikTok = {
    accounts: [
      createAccount(SECOND_ID, 'Second'),
      createAccount(FIRST_ID, 'First'),
      createAccount('6000000000000000000', 'Not authorized'),
    ],
    authorizedIds: [SECOND_ID, FIRST_ID],
    configurationError: undefined as Error | undefined,
    redeemedCodes: [] as string[],
    refusal: undefined as Error | undefined,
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
      tikTok.redeemedCodes.push(code);
      if (tikTok.refusal) {
        throw tikTok.refusal;
      }
      return 'member-token';
    },
    generateAuthUrl: (state: string) =>
      `https://business-api.tiktok.com/portal/auth?state=${state}`,
    listAuthorizedAdvertiserIds: async () => tikTok.authorizedIds,
    requireConfigured: () => {
      if (tikTok.configurationError) {
        throw tikTok.configurationError;
      }
    },
  } as unknown as TikTokAdsOAuthService;

  const adsService = {
    getAdAccounts: async (_token: string, ids: string[]) =>
      tikTok.accounts.filter(({ advertiserId }) => ids.includes(advertiserId)),
  } as unknown as TikTokAdsService;

  const controller = new TikTokAdsController(
    brandsService,
    credentialsService,
    oauthService,
    adsService,
    createMockLogger(),
  );

  return { controller, tikTok, rows };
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

describe('TikTokAdsController', () => {
  describe('connect', () => {
    it('answers with the authorization URL of a pending ads connection', async () => {
      const { controller, rows } = createHarness();

      const result = await controller.connect(request, owner, {
        brandId: 'brand-a',
      });

      expect(JSON.stringify(result)).toContain(
        'https://business-api.tiktok.com/portal/auth?state=state-1',
      );
      expect(rows).toEqual([
        expect.objectContaining({
          brandId: 'brand-a',
          isConnected: false,
          organizationId: 'org-a',
          platform: CredentialPlatform.TIKTOK_ADS,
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

    it('leaves no pending row when the deployment has no TikTok app', async () => {
      const { controller, tikTok, rows } = createHarness();
      tikTok.configurationError = new ServiceUnavailableException('missing');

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
        externalId: FIRST_ID,
        externalName: 'First',
        isConnected: true,
        organizationId: 'org-a',
      });
      expect(JSON.stringify(result)).not.toContain('member-token');
    });

    it('never redeems a code for another organization', async () => {
      const { controller, tikTok, row } = await createPending();

      const failure = await failureOf(
        controller.verify(
          request,
          { ...owner, organizationId: 'org-b' } as AuthenticatedUser,
          { code: 'code', state: 'state-1' },
        ),
      );

      expect(failure.status).toBe(HttpStatus.BAD_REQUEST);
      expect(tikTok.redeemedCodes).toEqual([]);
      expect(row.isConnected).toBe(false);
    });

    it.each([
      ['an approval', { code: 'code', state: 'state-1' }],
      ['a refusal', { error: 'access_denied', state: 'state-1' }],
      [
        'a refusal with a padded state',
        { error: 'access_denied', state: ' state-1 ' },
      ],
    ])(
      'leaves the row alone when a key limited to another brand sends %s',
      async (_label, body) => {
        const { controller, tikTok, row } = await createPending();
        const before = { ...row };

        const failure = await failureOf(
          controller.verify(
            request,
            { ...owner, allowedBrandIds: ['brand-c'] } as AuthenticatedUser,
            body,
          ),
        );

        expect(failure.status).toBe(HttpStatus.BAD_REQUEST);
        expect(tikTok.redeemedCodes).toEqual([]);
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
            { error: 'access_denied', state: 'state-1' },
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
            error: 'access_denied',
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

      expect(failure.response.detail).toBe('TikTok Ads credential not found');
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

    it('asks to connect again when TikTok refuses the code', async () => {
      const { controller, row, tikTok } = await createPending();
      tikTok.refusal = new TikTokAdsApiError(
        40110,
        'Auth code is expired',
        'request-1',
      );

      const failure = await failureOf(
        controller.verify(request, owner, { code: 'code', state: 'state-1' }),
      );

      expect(failure).toMatchObject({
        response: { title: 'TikTok authorization failed' },
        status: HttpStatus.BAD_REQUEST,
      });
      expect(row.isConnected).toBe(false);
      expect(row.accessToken).toBeUndefined();
    });

    it('connects nothing for a member without an ad account', async () => {
      const { controller, tikTok, row } = await createPending();
      tikTok.authorizedIds = [];

      const failure = await failureOf(
        controller.verify(request, owner, { code: 'code', state: 'state-1' }),
      );

      expect(failure).toMatchObject({
        response: { title: 'No TikTok ad account to connect' },
        status: HttpStatus.BAD_REQUEST,
      });
      expect(row.isConnected).toBe(false);
    });

    it.each([{ code: 'code' }, { state: 'state-1' }])(
      'refuses an incomplete callback %j',
      async (body) => {
        const { controller, tikTok } = await createPending();

        const failure = await failureOf(
          controller.verify(request, owner, body),
        );

        expect(failure.status).toBe(HttpStatus.BAD_REQUEST);
        expect(tikTok.redeemedCodes).toEqual([]);
      },
    );
  });

  it('is stored under its own database platform', () => {
    expect(toPrismaCredentialPlatform(CredentialPlatform.TIKTOK_ADS)).toBe(
      'TIKTOK_ADS',
    );
    expect(toPrismaCredentialPlatform(CredentialPlatform.TIKTOK)).toBe(
      'TIKTOK',
    );
  });
});
