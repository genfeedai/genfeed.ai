import { AbTestSuggestionHarnessService } from '@api/services/content-optimization/ab-test-suggestion-harness.service';
import { ContentOptimizationController } from '@api/services/content-optimization/content-optimization.controller';
import { ContentOptimizationService } from '@api/services/content-optimization/content-optimization.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

describe('OrganizationBrandGuard on brand optimization routes', () => {
  const brands = [
    { id: 'brand-own', isDeleted: false, organizationId: 'org-1' },
    { id: 'brand-removed', isDeleted: true, organizationId: 'org-1' },
    { id: 'brand-other', isDeleted: false, organizationId: 'org-2' },
  ];
  const optimization = {
    analyzePerformance: vi.fn().mockResolvedValue({}),
    optimizePrompt: vi.fn().mockResolvedValue({}),
  };
  let app: INestApplication;

  beforeAll(async () => {
    const fixture = await Test.createTestingModule({
      controllers: [ContentOptimizationController],
      providers: [
        { provide: ContentOptimizationService, useValue: optimization },
        { provide: AbTestSuggestionHarnessService, useValue: {} },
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
                    ([key, value]) =>
                      brand[key as keyof (typeof brands)[number]] === value,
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
                organizationId: 'org-1',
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
    vi.clearAllMocks();
  });

  it("serves the organization's own brand", async () => {
    await request(app.getHttpServer())
      .get('/brands/brand-own/optimization/analysis')
      .expect(200);

    expect(optimization.analyzePerformance).toHaveBeenCalledWith(
      'org-1',
      'brand-own',
      expect.anything(),
    );
  });

  it.each(['brand-other', 'brand-removed', 'brand-unknown'])(
    'answers 404 for %s without doing any work',
    async (brandId) => {
      await request(app.getHttpServer())
        .get(`/brands/${brandId}/optimization/analysis`)
        .expect(404);
      await request(app.getHttpServer())
        .post(`/brands/${brandId}/optimization/optimize-prompt`)
        .send({ prompt: 'A launch post' })
        .expect(404);

      expect(optimization.analyzePerformance).not.toHaveBeenCalled();
      expect(optimization.optimizePrompt).not.toHaveBeenCalled();
    },
  );
});
