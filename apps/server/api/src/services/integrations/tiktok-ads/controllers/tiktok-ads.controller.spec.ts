import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandsService } from '@api/collections/brands/services/brands.service';
import type { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { API_KEY_SCOPES_KEY } from '@api/helpers/guards/api-key/api-key.guard';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { TikTokAdsController } from '@api/services/integrations/tiktok-ads/controllers/tiktok-ads.controller';
import { TikTokAdsConnectDto } from '@api/services/integrations/tiktok-ads/dto/tiktok-ads-connect.dto';
import { TikTokAdsService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads.service';
import {
  ApiKeyConnectErrorCode,
  ApiKeyScope,
  CredentialPlatform,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import {
  type ArgumentMetadata,
  BadRequestException,
  HttpException,
} from '@nestjs/common';
import type { Request } from 'express';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

const TOKEN = 'business-api-token';
const ADVERTISER_ID = '7000000000000000001';
const brand = { id: testId('brand'), organizationId: testId('org') };
const user = {
  organizationId: brand.organizationId,
  userId: testId('user'),
} as unknown as User;
const request = {
  originalUrl: '/services/tiktok-ads/connect',
} as unknown as Request;

type Row = Record<string, unknown>;

/** TikTok's answer for a token: which advertisers it may read, or an error. */
function createHarness(
  provider: { code?: number; isOffline?: boolean; visible?: string[] } = {},
) {
  const { code = 0, isOffline = false, visible = [ADVERTISER_ID] } = provider;
  const http = {
    get: (_url: string, { params }: { params: Record<string, string> }) => {
      if (isOffline) return throwError(() => new Error('socket hang up'));
      const ids = JSON.parse(params.advertiser_ids ?? '[]') as string[];
      const list = visible
        .filter((id) => ids.includes(id))
        .map((id) => ({
          advertiser_id: id,
          currency: 'EUR',
          name: 'Example advertiser',
          status: 'STATUS_ENABLE',
          timezone: 'Europe/Paris',
        }));
      return of({
        data: {
          code,
          data: code === 0 ? { list } : {},
          message: code === 0 ? 'OK' : 'Refused',
          request_id: 'r-1',
        },
      });
    },
  };
  const rows: Row[] = [];
  const credentials = {
    createPendingForBrand: async (
      owner: typeof brand,
      userId: string,
      platform: CredentialPlatform,
      fields: Row,
    ) => {
      const row: Row = {
        ...fields,
        brandId: owner.id,
        id: testId('credential'),
        isConnected: false,
        organizationId: owner.organizationId,
        platform,
        userId,
      };
      rows.push(row);
      return row;
    },
    updateExternalProfile: async (
      id: string,
      organizationId: string,
      profile: { id: string; name: string },
    ) => {
      const row = rows.find(
        (item) => item.id === id && item.organizationId === organizationId,
      );
      if (!row) throw new Error('Credential not found');
      return Object.assign(row, {
        externalId: profile.id,
        externalName: profile.name,
        isConnected: true,
      });
    },
  };
  const brands = {
    findOne: async (where: typeof brand) =>
      where.id === brand.id && where.organizationId === brand.organizationId
        ? brand
        : null,
  };
  const logger = createMockLogger();
  const controller = new TikTokAdsController(
    brands as unknown as BrandsService,
    credentials as unknown as CredentialsService,
    new TikTokAdsService(http as unknown as HttpService, logger),
  );
  const connect = (body: Partial<TikTokAdsConnectDto> = {}, caller = user) =>
    controller.connect(request, caller, {
      accessToken: TOKEN,
      advertiserId: ADVERTISER_ID,
      brandId: brand.id,
      ...body,
    });
  const refusal = async (
    ...args: Parameters<typeof connect>
  ): Promise<{ body: string; status: number }> => {
    const error: unknown = await connect(...args).then(
      () => undefined,
      (reason: unknown) => reason,
    );
    if (!(error instanceof HttpException)) {
      throw new Error('Expected the connect to be refused');
    }
    return {
      body: JSON.stringify(error.getResponse()),
      status: error.getStatus(),
    };
  };
  return { connect, logger, refusal, rows };
}

describe('TikTokAdsController', () => {
  it('stores the verified advertiser on its own ads credential', async () => {
    const { connect, rows } = createHarness();

    const response = await connect({ accessToken: ` ${TOKEN} ` });

    expect(rows).toEqual([
      expect.objectContaining({
        accessToken: TOKEN,
        brandId: brand.id,
        externalId: ADVERTISER_ID,
        externalName: 'Example advertiser',
        organizationId: brand.organizationId,
        platform: CredentialPlatform.TIKTOK_ADS,
        userId: user.userId,
      }),
    ]);
    expect(JSON.stringify(response)).toContain(ADVERTISER_ID);
    expect(JSON.stringify(response)).not.toContain(TOKEN);
  });

  it.each([40102, 40104, 40105])(
    'asks for a new token when TikTok answers %i, and stores nothing',
    async (code) => {
      const { logger, refusal, rows } = createHarness({ code });

      const { body, status } = await refusal();

      expect(status).toBe(400);
      expect(body).toContain(ApiKeyConnectErrorCode.KEY_REJECTED);
      expect(rows).toEqual([]);
      const logged = [logger.error, logger.warn, logger.log].flatMap(
        (method) => vi.mocked(method).mock.calls,
      );
      expect(JSON.stringify(logged)).not.toContain(TOKEN);
    },
  );

  it.each([
    ['refuses the advertiser', { code: 40001 }],
    ['leaves the advertiser out', { visible: ['7000000000000000002'] }],
  ])(
    'names the advertiser as the problem when TikTok %s',
    async (_case, provider) => {
      const { refusal, rows } = createHarness(provider);

      const { body, status } = await refusal();

      expect(status).toBe(400);
      expect(body).toContain('cannot read that TikTok advertiser');
      expect(rows).toEqual([]);
    },
  );

  it('does not blame the token when TikTok is unreachable', async () => {
    const { refusal, rows } = createHarness({ isOffline: true });

    const { body, status } = await refusal();

    expect(status).toBe(500);
    expect(body).not.toContain(ApiKeyConnectErrorCode.KEY_REJECTED);
    expect(rows).toEqual([]);
  });

  it.each([
    ['a brand of another organization', { brandId: testId('brand', 2) }, user],
    [
      'a brand outside the caller API key',
      {},
      { ...user, allowedBrandIds: [testId('brand', 2)] } as unknown as User,
    ],
    ['a blank token', { accessToken: '   ' }, user],
  ])('refuses %s', async (_case, body, caller) => {
    const { refusal, rows } = createHarness();

    expect((await refusal(body, caller)).status).toBe(400);
    expect(rows).toEqual([]);
  });

  it('keeps the connect behind the admin scope', () => {
    expect(
      Reflect.getMetadata(
        API_KEY_SCOPES_KEY,
        TikTokAdsController.prototype.connect,
      ),
    ).toEqual([ApiKeyScope.ADMIN]);
  });

  it.each([
    { advertiserId: 'act-1' },
    { advertiserId: undefined },
    { accessToken: undefined },
    { accessToken: 'x'.repeat(501) },
    { brandId: 'not-an-id' },
  ])('refuses the malformed body %o', async (change) => {
    const body = {
      accessToken: TOKEN,
      advertiserId: ADVERTISER_ID,
      brandId: brand.id,
    };
    const run = (value: unknown) =>
      new ValidationPipe().transform(value, {
        metatype: TikTokAdsConnectDto,
        type: 'body',
      } as ArgumentMetadata);

    await expect(run(body)).resolves.toMatchObject(body);
    await expect(run({ ...body, ...change })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
