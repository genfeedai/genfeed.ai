/**
 * These routes read the API key themselves, after the global guards. A key
 * without a brand limit of its own must still see no more than its member.
 */

import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { ManagedInferenceController } from '@api/endpoints/v1/managed-inference/managed-inference.controller';
import { ManagedInferenceService } from '@api/endpoints/v1/managed-inference/managed-inference.service';
import { Models3dController } from '@api/endpoints/v1/models3d/models3d.controller';
import { Models3dService } from '@api/endpoints/v1/models3d/services/models3d.service';
import { BrandLimitInterceptor } from '@api/helpers/interceptors/brand-limit/brand-limit.interceptor';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ActionOrigin, ApiKeyCategory, MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { getBrandLimit } from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { INestApplication } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => true,
}));

const OWN_BRAND = testId('ownbrand');
const OTHER_BRAND = testId('otherbrand');
const RENDER = testId('render');

const membership = { brandIds: [] as string[], role: MemberRole.CREATOR };
const scopes = ['models3d:read', 'managed-inference:execute'];

const apiKeysService = {
  canSwitchOrganizations: () => false,
  checkRateLimit: async () => ({
    allowed: true,
    limit: 60,
    retryAfterSeconds: 0,
  }),
  findByKey: async () => ({
    allowedIps: [],
    category: ApiKeyCategory.GENFEEDAI,
    defaultBrandId: null,
    expiresAt: null,
    id: 'key-1',
    isRevoked: false,
    metadata: null,
    organizationId: 'org-1',
    rateLimit: 60,
    scopes,
    userId: 'user-1',
  }),
  hasScope: () => true,
  isActiveMember: async () => true,
  isIpAllowed: () => true,
  isMcpOAuthSession: () => false,
  readMcpAccessMode: () => 'standard',
  resolveActionOrigin: () => ActionOrigin.API,
  resolveAnyBrandId: async () => OTHER_BRAND,
  resolveEffectiveOrganizationId: async () => 'org-1',
  resolveValidDefaultBrandId: async () => undefined,
  updateLastUsed: async () => undefined,
};

const reach = async () => ({ brands: getBrandLimit() ?? 'every brand' });

describe('brand reach of routes that read the API key themselves', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ManagedInferenceController, Models3dController],
      providers: [
        BrandAccessService,
        { provide: ApiKeysService, useValue: apiKeysService },
        { provide: ManagedInferenceService, useValue: { execute: reach } },
        { provide: Models3dService, useValue: { get: reach } },
        {
          provide: PrismaService,
          useValue: asPrismaService({
            brand: { findFirst: async () => null },
            credential: { findFirst: async () => null },
            ingredient: { findFirst: async () => null },
            member: {
              findFirst: async () => ({
                brands: membership.brandIds.map((id) => ({ id })),
                role: { key: membership.role },
              }),
            },
            organization: {
              findFirst: async () => ({
                apiKeys: [{ metadata: null, scopes }],
                id: 'org-1',
              }),
            },
            post: { findFirst: async () => null },
          }),
        },
        { provide: APP_INTERCEPTOR, useClass: BrandLimitInterceptor },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());
  const calls = [
    ['3D renders', () => http().get(`/models3d/${RENDER}`)],
    ['managed inference', () => http().post('/managed-inference').send({})],
  ] as const;

  it.each(calls)('%s: holds the key to its member', async (_name, call) => {
    membership.role = MemberRole.CREATOR;
    membership.brandIds = [OWN_BRAND];

    const response = await call().set('Authorization', 'Bearer gf_test_key');

    expect(response.body).toEqual({ brands: [OWN_BRAND] });
  });

  it.each(calls)('%s: refuses a member with no brand', async (_name, call) => {
    membership.role = MemberRole.CREATOR;
    membership.brandIds = [];

    const response = await call().set('Authorization', 'Bearer gf_test_key');

    expect(response.status).toBe(403);
  });

  it.each(calls)("%s: leaves an owner's key alone", async (_name, call) => {
    membership.role = MemberRole.OWNER;
    membership.brandIds = [];

    const response = await call().set('Authorization', 'Bearer gf_test_key');

    expect(response.body).toEqual({ brands: 'every brand' });
  });
});
