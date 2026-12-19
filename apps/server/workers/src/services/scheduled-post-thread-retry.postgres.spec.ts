import { randomUUID } from 'node:crypto';
import { TargetExecutionState } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { loadScheduledActionPost } from '@workers/services/scheduled-post-action-load.util';
import { createFixtureTables } from '@workers/testing/schema-fixture-tables';
import { Pool } from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: a disposable loopback database, never production.
const connection = process.env.WORKFLOW_BILLING_TEST_DATABASE_URL;

const PARENT_FAILED = { code: 'parent_failed', message: 'Parent post failed' };

/**
 * Only SCHEDULED replies go out with their parent, and a failed parent fails
 * its replies. Each way of scheduling the parent again must bring back exactly
 * the replies that failed with it (#12173).
 */
describe.skipIf(!connection)(
  'Thread replies after a retry (PostgreSQL)',
  () => {
    const schema = `thread_retry_${randomUUID().replaceAll('-', '')}`;
    let pool: Pool;
    let prisma: PrismaClient;

    async function post(
      id: string,
      values: {
        externalId?: string;
        isDeleted?: boolean;
        organizationId?: string;
        parentId?: string;
        scheduledDate?: Date;
        state: string;
        targetError?: unknown;
        threadDelayMinutes?: number;
      },
    ) {
      await pool.query(
        `INSERT INTO "${schema}"."posts" ("id","organizationId","userId","brandId","parentId","targetExecutionState","targetError","externalId","isDeleted","threadDelayMinutes","scheduledDate","category","description","updatedAt") VALUES ($1,$2,'user-1','brand-1',$3,$4,$5,$6,$7,$8,$9,'TEXT','Reply text',now())`,
        [
          id,
          values.organizationId ?? 'org-1',
          values.parentId ?? null,
          values.state,
          values.targetError ? JSON.stringify(values.targetError) : null,
          values.externalId ?? null,
          values.isDeleted ?? false,
          values.threadDelayMinutes ?? null,
          values.scheduledDate ?? null,
        ],
      );
    }
    const reply = (
      id: string,
      values: Partial<Parameters<typeof post>[1]> = {},
    ) =>
      post(id, {
        parentId: 'parent-1',
        state: TargetExecutionState.FAILED,
        targetError: PARENT_FAILED,
        ...values,
      });
    const load = () =>
      loadScheduledActionPost(
        prisma as unknown as Parameters<typeof loadScheduledActionPost>[0],
        { organizationId: 'org-1', postId: 'parent-1' },
      );
    async function state(id: string) {
      const { rows } = await pool.query(
        `SELECT "targetExecutionState" AS state, "targetError" AS error FROM "${schema}"."posts" WHERE "id" = $1`,
        [id],
      );
      return rows[0] as { error: unknown; state: string };
    }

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
          new Set(['Credential', 'Ingredient', 'Post', 'PostIngredient']),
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
    });

    beforeEach(async () => {
      await pool.query(`TRUNCATE "${schema}"."posts"`);
    });

    afterAll(async () => {
      await prisma?.$disconnect();
      await pool?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool?.end();
    });

    it('loads the immediate and delayed replies that failed with the parent', async () => {
      await post('parent-1', { state: TargetExecutionState.SCHEDULED });
      await reply('immediate');
      await reply('delayed', { threadDelayMinutes: 30 });

      const loaded = await load();

      const children = (
        loaded as unknown as {
          children: Array<{ id: string; threadDelayMinutes: number | null }>;
        }
      ).children;
      expect(
        children
          .map(({ id, threadDelayMinutes }) => ({ id, threadDelayMinutes }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      ).toEqual([
        { id: 'delayed', threadDelayMinutes: 30 },
        { id: 'immediate', threadDelayMinutes: null },
      ]);
      await expect(state('immediate')).resolves.toEqual({
        error: null,
        state: TargetExecutionState.SCHEDULED,
      });
    });

    it('leaves every reply that did not fail with the parent as it was', async () => {
      const ownError = {
        code: 'publish_validation_failed',
        message: 'Too long',
      };
      await post('parent-1', { state: TargetExecutionState.SCHEDULED });
      await post('parent-2', { state: TargetExecutionState.SCHEDULED });
      await reply('delivered', {
        externalId: 'tweet-1',
        state: TargetExecutionState.PUBLISHED,
        targetError: undefined,
      });
      await reply('delivered-then-failed', { externalId: 'tweet-2' });
      await reply('cancelled', { state: TargetExecutionState.CANCELLED });
      await reply('own-error', { targetError: ownError });
      // A publisher records no error for a reply with an unknown outcome.
      await reply('unknown-outcome', { targetError: undefined });
      await reply('deleted', { isDeleted: true });
      await reply('other-parent', { parentId: 'parent-2' });
      await reply('other-org', { organizationId: 'org-2' });

      const loaded = await load();

      expect((loaded as unknown as { children: unknown[] }).children).toEqual(
        [],
      );
      await expect(state('delivered')).resolves.toMatchObject({
        state: TargetExecutionState.PUBLISHED,
      });
      await expect(state('cancelled')).resolves.toMatchObject({
        state: TargetExecutionState.CANCELLED,
      });
      await expect(state('own-error')).resolves.toEqual({
        error: ownError,
        state: TargetExecutionState.FAILED,
      });
      for (const id of [
        'delivered-then-failed',
        'unknown-outcome',
        'deleted',
        'other-parent',
        'other-org',
      ]) {
        await expect(state(id)).resolves.toMatchObject({
          state: TargetExecutionState.FAILED,
        });
      }
    });

    it.each([
      TargetExecutionState.FAILED,
      TargetExecutionState.PUBLISHED,
      TargetExecutionState.DRAFT,
      TargetExecutionState.CANCELLED,
    ])(
      'keeps the replies failed while the parent is %s',
      async (parentState) => {
        await post('parent-1', { state: parentState });
        await reply('immediate');

        await expect(load()).resolves.toBeNull();
        await expect(state('immediate')).resolves.toEqual({
          error: PARENT_FAILED,
          state: TargetExecutionState.FAILED,
        });
      },
    );
  },
);
