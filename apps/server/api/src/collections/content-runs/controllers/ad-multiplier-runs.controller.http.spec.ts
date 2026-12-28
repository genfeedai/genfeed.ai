import { AdMultiplierRunsController } from '@api/collections/content-runs/controllers/ad-multiplier-runs.controller';
import { AdMultiplierRunsService } from '@api/collections/content-runs/services/ad-multiplier-runs.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const ORGANIZATION_ID = testId('org');

describe('ad multiplier routes', () => {
  const brands = [
    { id: 'brand-own', isDeleted: false, organizationId: ORGANIZATION_ID },
    { id: 'brand-other', isDeleted: false, organizationId: 'org-2' },
  ];
  const runs = {
    advance: vi.fn(),
    keep: vi.fn(async () => ({ id: 'run-1' })),
    list: vi.fn(async () => []),
    quote: vi.fn(),
    readAccounts: vi.fn(async () => ({
      hasElevenLabs: false,
      hasHeyGen: true,
    })),
    retry: vi.fn(),
    start: vi.fn(),
  };
  let memberRole = MemberRole.CREATOR;
  let app: INestApplication;

  beforeAll(async () => {
    const fixture = await Test.createTestingModule({
      controllers: [AdMultiplierRunsController],
      providers: [
        { provide: AdMultiplierRunsService, useValue: runs },
        {
          provide: MembersService,
          useValue: { findOne: async () => ({ role: { key: memberRole } }) },
        },
        {
          provide: PrismaService,
          useValue: {
            brand: {
              findFirst: async ({
                where,
              }: {
                where: Record<string, unknown>;
              }) =>
                brands.find((brand) =>
                  Object.entries(where).every(
                    ([key, value]) => Reflect.get(brand, key) === value,
                  ),
                ) ?? null,
            },
          },
        },
        {
          provide: APP_GUARD,
          useValue: {
            canActivate(context: ExecutionContext) {
              context.switchToHttp().getRequest().user = {
                organizationId: ORGANIZATION_ID,
                userId: 'user-1',
              };
              return true;
            },
          },
        },
      ],
    }).compile();
    app = fixture.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
  });
  afterEach(() => {
    memberRole = MemberRole.CREATOR;
    vi.clearAllMocks();
  });

  it("lists the versions of the caller's own brand", async () => {
    await request(app.getHttpServer())
      .get('/brands/brand-own/ad-multiplier-runs?sourceVideoId=video-1')
      .expect(200);

    expect(runs.list).toHaveBeenCalledWith(
      ORGANIZATION_ID,
      'brand-own',
      expect.objectContaining({ sourceVideoId: 'video-1' }),
    );
  });

  it.each([
    ['post', 'quote', 'quote'],
    ['post', '', 'start'],
    ['get', '', 'list'],
    ['get', 'accounts', 'readAccounts'],
    ['post', 'run-1/reconcile', 'advance'],
    ['post', 'run-1/versions/version-1/retry', 'retry'],
    ['post', 'run-1/versions/version-1/keep', 'keep'],
  ] as const)(
    "%s /%s answers 404 for another organization's brand",
    async (method, path, action) => {
      await request(app.getHttpServer())
        [method](`/brands/brand-other/ad-multiplier-runs/${path}`)
        .send({})
        .expect(404);

      expect(runs[action]).not.toHaveBeenCalled();
    },
  );

  it('tells a creator which supplier accounts can be used', async () => {
    const response = await request(app.getHttpServer())
      .get('/brands/brand-own/ad-multiplier-runs/accounts')
      .expect(200);

    expect(response.body).toEqual({ hasElevenLabs: false, hasHeyGen: true });
    expect(runs.readAccounts).toHaveBeenCalledWith(ORGANIZATION_ID);
  });

  it('lets a creator make and keep versions', async () => {
    await request(app.getHttpServer())
      .post(
        '/brands/brand-own/ad-multiplier-runs/run-1/versions/version-1/keep',
      )
      .send({ isKept: true })
      .expect(201);

    expect(runs.keep).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['', 'start'],
    ['run-1/reconcile', 'advance'],
    ['run-1/versions/version-1/retry', 'retry'],
    ['run-1/versions/version-1/keep', 'keep'],
  ] as const)(
    'refuses a read-only member on post /%s',
    async (path, action) => {
      memberRole = MemberRole.ANALYTICS;

      await request(app.getHttpServer())
        .post(`/brands/brand-own/ad-multiplier-runs/${path}`)
        .send({})
        .expect(403);

      expect(runs[action]).not.toHaveBeenCalled();
    },
  );
});
