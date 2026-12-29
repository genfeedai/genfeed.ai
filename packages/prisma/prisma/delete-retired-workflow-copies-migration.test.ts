import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Pool, type PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';

// A disposable database; each test builds its own schema, never DATABASE_URL.
const connectionString = process.env.KNOWLEDGE_TEST_DATABASE_URL;

const migration = readFileSync(
  new URL(
    './migrations/20261225213000_delete_retired_workflow_copies/migration.sql',
    import.meta.url,
  ),
  'utf8',
);

type Copy = {
  actionIds?: string[];
  id: string;
  immutable?: boolean;
  isDeleted?: boolean;
  organizationId: string;
  sourceType?: string;
  versionId?: string;
};

async function inSchema(run: (client: PoolClient) => Promise<void>) {
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  const schema = `retired_copies_${randomUUID().replaceAll('-', '')}`;
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    await client.query(`
      CREATE TABLE "data_backfills" (
        "id" text PRIMARY KEY,
        "report" jsonb NOT NULL,
        "completedAt" timestamp NOT NULL DEFAULT now()
      );
      CREATE TABLE "workflows" (
        "id" text PRIMARY KEY,
        "organizationId" text NOT NULL,
        "currentVersionId" text NOT NULL UNIQUE,
        "isDeleted" boolean NOT NULL,
        "metadata" jsonb
      );
      CREATE TABLE "workflow_versions" (
        "id" text PRIMARY KEY,
        "workflowId" text NOT NULL REFERENCES "workflows"("id") ON DELETE CASCADE,
        "graph" jsonb NOT NULL
      );
      ALTER TABLE "workflows"
        ADD FOREIGN KEY ("currentVersionId") REFERENCES "workflow_versions"("id")
        ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;
      CREATE TABLE "workflow_executions" (
        "id" text PRIMARY KEY,
        "workflowId" text NOT NULL REFERENCES "workflows"("id") ON DELETE RESTRICT,
        "workflowVersionId" text NOT NULL REFERENCES "workflow_versions"("id") ON DELETE RESTRICT
      );
    `);
    await run(client);
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    client.release();
    await pool.end();
  }
}

/** Defaults to a copy exactly as the version migration retired it. */
async function addCopy(client: PoolClient, copy: Copy) {
  const versionId = copy.versionId ?? `wv_legacy_${copy.id}`;
  const nodes = (copy.actionIds ?? ['proactiveAgentStrategies']).map(
    (actionId, index) => ({
      data: { config: { actionId, parameters: {} } },
      id: `node-${index}`,
      type: 'genfeedAction',
    }),
  );
  await client.query('BEGIN');
  await client.query(
    `INSERT INTO "workflows" VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [
      copy.id,
      copy.organizationId,
      versionId,
      copy.isDeleted ?? true,
      JSON.stringify({
        sourceTemplateId: 'proactive-agent-strategies',
        sourceType: copy.sourceType ?? 'seeded-template',
        systemWorkflow: {
          canonicalId: 'proactive-agent-strategies',
          immutable: copy.immutable ?? true,
          kind: 'system-workflow',
          owner: 'genfeed',
        },
      }),
    ],
  );
  await client.query(
    `INSERT INTO "workflow_versions" VALUES ($1, $2, $3::jsonb)`,
    [versionId, copy.id, JSON.stringify({ edges: [], nodes })],
  );
  await client.query('COMMIT');
  await client.query(`INSERT INTO "workflow_executions" VALUES ($1, $2, $3)`, [
    `run-${copy.id}`,
    copy.id,
    versionId,
  ]);
}

async function column(client: PoolClient, sql: string): Promise<string[]> {
  const { rows } = await client.query<{ value: string }>(sql);
  return rows.map((row) => row.value);
}

/** What the platform schedule sweep reads as "this organization opted out". */
const optedOut = (client: PoolClient) =>
  column(
    client,
    `SELECT DISTINCT "organizationId" AS "value" FROM "workflows"
     WHERE "metadata"->>'sourceTemplateId' = 'proactive-agent-strategies' ORDER BY 1`,
  );

describe.skipIf(!connectionString)(
  'delete retired workflow copies migration on PostgreSQL (#14493)',
  () => {
    it('unblocks an organization whose only copy was retired and removes its runs', async () => {
      await inSchema(async (client) => {
        await addCopy(client, { id: 'retired', organizationId: 'org-retired' });
        expect(await optedOut(client)).toEqual(['org-retired']);

        await client.query(migration);

        expect(await optedOut(client)).toEqual([]);
        expect(
          await column(
            client,
            `SELECT "id" AS "value" FROM "workflow_executions"
             UNION ALL SELECT "id" FROM "workflow_versions"`,
          ),
        ).toEqual([]);
        const { rows } = await client.query(
          `SELECT "report" FROM "data_backfills" WHERE "id" = 'delete_retired_workflow_copies_20261225'`,
        );
        expect(rows).toEqual([
          { report: { executionsDeleted: 1, workflowsDeleted: 1 } },
        ]);
      });
    });

    it.each([
      ['a live copy', { isDeleted: false }],
      ['a copy the organization installed', { sourceType: 'system-catalog' }],
      ['a copy the organization could edit', { immutable: false }],
      ['a copy edited since the migration', { versionId: 'version-2' }],
      ['a working copy', { actionIds: ['generateText'] }],
      [
        'a copy with one working step',
        { actionIds: ['proactiveAgentStrategies', 'generateText'] },
      ],
      ['a copy without steps', { actionIds: [] }],
    ])('keeps %s and its runs', async (_label, copy: Partial<Copy>) => {
      await inSchema(async (client) => {
        await addCopy(client, { id: 'kept', organizationId: 'org', ...copy });

        await client.query(migration);

        expect(await optedOut(client)).toEqual(['org']);
        expect(
          await column(
            client,
            `SELECT "id" AS "value" FROM "workflow_executions"`,
          ),
        ).toEqual(['run-kept']);
      });
    });

    it('can be applied again and to an empty database', async () => {
      await inSchema(async (client) => {
        await client.query(migration);
        await addCopy(client, { id: 'retired', organizationId: 'org' });
        await client.query(migration);
        await client.query(migration);

        expect(await optedOut(client)).toEqual([]);
      });
    });
  },
);
