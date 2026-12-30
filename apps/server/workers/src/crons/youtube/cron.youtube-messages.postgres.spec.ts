import { randomUUID } from 'node:crypto';
import { CredentialPlatform, PrismaClient } from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { CronYoutubeMessagesService } from '@workers/crons/youtube/cron.youtube-messages.service';
import { YOUTUBE_MAINTENANCE_ACTION_IDS } from '@workers/crons/youtube/youtube-maintenance-workflow-definition';
import { createFixtureTables } from '@workers/testing/schema-fixture-tables';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: a disposable loopback database, never production.
const connection = process.env.WORKFLOW_BILLING_TEST_DATABASE_URL;

type DiscoverAction = (request: {
  input: { request: Record<string, unknown> };
}) => Promise<{ items: Array<{ credentialId: string }> }>;

/**
 * The YouTube comments sweep against real PostgreSQL rows: which channels the
 * sweep hands to comment ingestion (#15101).
 */
describe.skipIf(!connection)(
  'YouTube comments sweep discovery (PostgreSQL)',
  () => {
    const schema = `youtube_comments_${randomUUID().replaceAll('-', '')}`;
    let pool: Pool;
    let prisma: PrismaClient;
    let discover: DiscoverAction;

    beforeAll(async () => {
      if (
        !connection ||
        !['localhost', '127.0.0.1', '[::1]'].includes(
          new URL(connection).hostname,
        )
      ) {
        throw new Error('Dedicated loopback PostgreSQL fixture is mandatory');
      }
      pool = new Pool({ connectionString: connection, max: 2 });
      const setup = await pool.connect();
      try {
        await setup.query(`CREATE SCHEMA "${schema}"`);
        await setup.query(`SET search_path TO "${schema}"`);
        await createFixtureTables(
          { query: setup.query.bind(setup) },
          new Set(['Credential', 'Organization']),
        );
      } finally {
        setup.release();
      }
      const url = new URL(connection);
      url.searchParams.set('options', `-c search_path=${schema}`);
      prisma = new PrismaClient({
        adapter: new PrismaPg(
          { connectionString: url.toString(), max: 2 },
          { schema },
        ),
      });
      const actions = new Map<string, DiscoverAction>();
      new CronYoutubeMessagesService(
        prisma as never,
        {
          registerAction: (id: string, action: DiscoverAction) =>
            actions.set(id, action),
          registerWorkflow: vi.fn(),
        } as never,
        {} as never,
      ).onModuleInit();
      const action = actions.get(
        YOUTUBE_MAINTENANCE_ACTION_IDS.DISCOVER_CREDENTIALS,
      );
      if (!action) throw new Error('discover action was not registered');
      discover = action;
    });

    afterAll(async () => {
      await prisma?.$disconnect();
      await pool?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool?.end();
    });

    async function seedChannel(isOrganizationDeleted: boolean) {
      const organizationId = randomUUID();
      await prisma.organization.create({
        data: {
          id: organizationId,
          isDeleted: isOrganizationDeleted,
          label: 'fixture',
          slug: organizationId,
          userId: 'user',
        },
      });
      const credential = await prisma.credential.create({
        data: {
          brandId: 'brand',
          isConnected: true,
          organizationId,
          platform: CredentialPlatform.YOUTUBE,
          userId: 'user',
        },
      });
      return credential.id;
    }

    it('leaves out the channels of a deleted organization', async () => {
      const live = await seedChannel(false);
      const deleted = await seedChannel(true);

      const { items } = await discover({
        input: { request: { requestedAt: new Date().toISOString() } },
      });
      const ids = items.map(({ credentialId }) => credentialId);

      expect(ids).toContain(live);
      expect(ids).not.toContain(deleted);
    });
  },
);
