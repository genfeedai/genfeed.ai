/**
 * Integrations E2E Tests
 * Tests integration CRUD operations with real database (Prisma)
 * All external services are mocked to prevent real API calls
 */

import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import {
  createTestBrand,
  createTestIntegration,
  createTestMember,
  createTestOrganization,
  generateIdString,
} from '@api-test/e2e/e2e-test.utils';
import {
  createTestDatabaseHelper,
  E2ETestModule,
  MockBetterAuthGuard,
  TestDatabaseHelper,
} from '@api-test/e2e-test.module';
import { IntegrationPlatform } from '@genfeedai/contracts';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';

describe('Integrations E2E Tests', () => {
  let app: INestApplication;
  let dbHelper: TestDatabaseHelper;
  let testOrganization: ReturnType<typeof createTestOrganization>;

  beforeAll(async () => {
    const dynamicModule = await E2ETestModule.forIntegrations();

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [dynamicModule],
    })
      .overrideGuard(BetterAuthGuard)
      .useClass(MockBetterAuthGuard)
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        forbidNonWhitelisted: true,
        transform: true,
        whitelist: true,
      }),
    );
    app.setGlobalPrefix('v1');

    await app.init();

    dbHelper = createTestDatabaseHelper(moduleRef);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await dbHelper.clearDatabase();

    testOrganization = createTestOrganization({
      id: generateIdString(),
      label: 'Integration Test Org',
      // Seeding the org upserts its owner user; brand and member FKs need it.
      userId: 'e2e-test-user',
    });

    await dbHelper.seedCollection('organizations', [testOrganization]);

    // OrganizationsIntegrationsController runs the real RolesGuard, so the
    // MockBetterAuthGuard user ('e2e-test-user') needs an owner membership.
    const testBrand = createTestBrand({
      id: generateIdString(),
      label: 'Integration Test Brand',
      organizationId: testOrganization.id,
      // Unique per test: brands referenced by immutable content version pins
      // from other specs survive clearDatabase, so a fixed slug collides.
      slug: `integration-test-brand-${testOrganization.id}`,
      userId: 'e2e-test-user',
    });
    await dbHelper.seedCollection('brands', [testBrand]);
    await dbHelper.seedCollection('members', [
      createTestMember({
        id: generateIdString(),
        currentBrandId: testBrand.id,
        organizationId: testOrganization.id,
        roleId: 'owner',
        userId: 'e2e-test-user',
      }),
    ]);
  });

  const orgPath = () => `/v1/organizations/${testOrganization.id}/integrations`;
  const unwrapResource = (body: unknown): Record<string, unknown> => {
    const record = body as { data?: { attributes?: Record<string, unknown> } };
    return record?.data?.attributes ?? (body as Record<string, unknown>);
  };
  const unwrapCollection = (body: unknown): Record<string, unknown>[] => {
    const record = body as {
      data?: Array<{ attributes?: Record<string, unknown> }>;
    };
    if (Array.isArray(record?.data)) {
      return record.data.map((item) => item.attributes ?? item);
    }
    return Array.isArray(body) ? (body as Record<string, unknown>[]) : [];
  };

  describe('POST /v1/organizations/:organizationId/integrations', () => {
    it('should create a telegram integration', async () => {
      const response = await request(app.getHttpServer())
        .post(orgPath())
        .send({
          botToken: 'test-telegram-bot-token',
          config: { defaultWorkflow: 'wf-test' },
          platform: IntegrationPlatform.TELEGRAM,
        })
        .expect(201);

      const integration = unwrapResource(response.body);
      expect(integration.platform).toBe(IntegrationPlatform.TELEGRAM);
      expect(
        (integration.config as { defaultWorkflow?: string }).defaultWorkflow,
      ).toBe('wf-test');
    });

    it('should create a slack integration', async () => {
      const response = await request(app.getHttpServer())
        .post(orgPath())
        .send({
          botToken: 'test-slack-bot-token',
          config: { appToken: 'test-app-token-placeholder' },
          platform: IntegrationPlatform.SLACK,
        })
        .expect(201);

      const integration = unwrapResource(response.body);
      expect(integration.platform).toBe(IntegrationPlatform.SLACK);
      expect((integration.config as { appToken?: string }).appToken).toBe(
        'test-app-token-placeholder',
      );
    });

    it('should create a discord integration', async () => {
      const response = await request(app.getHttpServer())
        .post(orgPath())
        .send({
          botToken: 'test-discord-bot-token',
          config: { allowedUserIds: ['user1', 'user2'] },
          platform: IntegrationPlatform.DISCORD,
        })
        .expect(201);

      const integration = unwrapResource(response.body);
      expect(integration.platform).toBe(IntegrationPlatform.DISCORD);
      expect(
        (integration.config as { allowedUserIds?: string[] }).allowedUserIds,
      ).toEqual(['user1', 'user2']);
    });

    it('should reject duplicate platform for same org', async () => {
      // Create first integration
      await request(app.getHttpServer())
        .post(orgPath())
        .send({
          botToken: 'test-token-1',
          platform: IntegrationPlatform.TELEGRAM,
        })
        .expect(201);

      // Try to create duplicate
      await request(app.getHttpServer())
        .post(orgPath())
        .send({
          botToken: 'test-token-2',
          platform: IntegrationPlatform.TELEGRAM,
        })
        .expect(400);
    });

    it('should reject invalid platform', async () => {
      await request(app.getHttpServer())
        .post(orgPath())
        .send({
          botToken: 'test-token',
          platform: 'invalid_platform',
        })
        .expect(400);
    });

    it('should reject missing botToken', async () => {
      await request(app.getHttpServer())
        .post(orgPath())
        .send({
          platform: IntegrationPlatform.TELEGRAM,
        })
        .expect(400);
    });
  });

  describe('GET /v1/organizations/:organizationId/integrations', () => {
    it('should list all integrations for an org', async () => {
      // Seed integrations directly
      const telegramIntegration = createTestIntegration({
        organizationId: testOrganization.id,
        platform: IntegrationPlatform.TELEGRAM,
      });
      const discordIntegration = createTestIntegration({
        organizationId: testOrganization.id,
        platform: IntegrationPlatform.DISCORD,
      });

      await dbHelper.seedCollection('orgintegrations', [
        telegramIntegration,
        discordIntegration,
      ]);

      const response = await request(app.getHttpServer())
        .get(orgPath())
        .expect(200);

      const integrations = unwrapCollection(response.body);
      expect(integrations).toHaveLength(2);
      const platforms = integrations.map((item) => item.platform);
      expect(platforms).toEqual(
        expect.arrayContaining([
          IntegrationPlatform.TELEGRAM,
          IntegrationPlatform.DISCORD,
        ]),
      );
    });

    it('should exclude soft-deleted integrations', async () => {
      const activeIntegration = createTestIntegration({
        isDeleted: false,
        organizationId: testOrganization.id,
        platform: IntegrationPlatform.TELEGRAM,
      });
      const deletedIntegration = createTestIntegration({
        isDeleted: true,
        organizationId: testOrganization.id,
        platform: IntegrationPlatform.DISCORD,
      });

      await dbHelper.seedCollection('orgintegrations', [
        activeIntegration,
        deletedIntegration,
      ]);

      const response = await request(app.getHttpServer())
        .get(orgPath())
        .expect(200);

      const integrations = unwrapCollection(response.body);
      expect(integrations).toHaveLength(1);
      expect(integrations[0].platform).toBe(IntegrationPlatform.TELEGRAM);
    });

    it('should return empty array when no integrations exist', async () => {
      const response = await request(app.getHttpServer())
        .get(orgPath())
        .expect(200);

      const integrations = unwrapCollection(response.body);
      expect(integrations).toHaveLength(0);
    });
  });

  describe('PATCH /v1/organizations/:organizationId/integrations/:id', () => {
    it('should update integration config', async () => {
      const integration = createTestIntegration({
        organizationId: testOrganization.id,
        platform: IntegrationPlatform.TELEGRAM,
      });

      await dbHelper.seedCollection('orgintegrations', [integration]);

      const response = await request(app.getHttpServer())
        .patch(`${orgPath()}/${integration.id}`)
        .send({
          config: { defaultWorkflow: 'new-workflow' },
        })
        .expect(200);

      const updated = unwrapResource(response.body);
      expect(
        (updated.config as { defaultWorkflow?: string }).defaultWorkflow,
      ).toBe('new-workflow');
    });

    it('should return 404 for non-existent integration', async () => {
      const fakeId = generateIdString();

      await request(app.getHttpServer())
        .patch(`${orgPath()}/${fakeId}`)
        .send({
          config: { defaultWorkflow: 'wf-test' },
        })
        .expect(404);
    });
  });

  describe('DELETE /v1/organizations/:organizationId/integrations/:id', () => {
    it('should soft delete an integration', async () => {
      const integration = createTestIntegration({
        organizationId: testOrganization.id,
        platform: IntegrationPlatform.TELEGRAM,
      });

      await dbHelper.seedCollection('orgintegrations', [integration]);

      await request(app.getHttpServer())
        .delete(`${orgPath()}/${integration.id}`)
        .expect(204);

      // Verify it's gone from list
      const response = await request(app.getHttpServer())
        .get(orgPath())
        .expect(200);

      const integrations = unwrapCollection(response.body);
      expect(integrations).toHaveLength(0);
    });

    it('should return 404 for non-existent integration', async () => {
      const fakeId = generateIdString();

      await request(app.getHttpServer())
        .delete(`${orgPath()}/${fakeId}`)
        .expect(404);
    });

    it('should return 404 on re-delete of already deleted integration', async () => {
      const integration = createTestIntegration({
        organizationId: testOrganization.id,
        platform: IntegrationPlatform.TELEGRAM,
      });

      await dbHelper.seedCollection('orgintegrations', [integration]);

      // First delete
      await request(app.getHttpServer())
        .delete(`${orgPath()}/${integration.id}`)
        .expect(204);

      // Second delete — should be 404
      await request(app.getHttpServer())
        .delete(`${orgPath()}/${integration.id}`)
        .expect(404);
    });
  });
});
