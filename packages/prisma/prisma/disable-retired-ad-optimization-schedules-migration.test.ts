import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Pool, type PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';

// A disposable database; the test builds its own schema, never DATABASE_URL.
const connectionString = process.env.KNOWLEDGE_TEST_DATABASE_URL;

const migration = readFileSync(
  new URL(
    './migrations/20261227100000_disable_retired_ad_optimization_schedules/migration.sql',
    import.meta.url,
  ),
  'utf8',
);

async function inSchema(run: (client: PoolClient) => Promise<void>) {
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  const schema = `ad_optimization_${randomUUID().replaceAll('-', '')}`;
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    await client.query(`
      CREATE TABLE "workflow_versions" (
        "id" text PRIMARY KEY,
        "graph" jsonb NOT NULL
      );
      CREATE TABLE "workflows" (
        "id" text PRIMARY KEY,
        "currentVersionId" text NOT NULL REFERENCES "workflow_versions"("id"),
        "isScheduleEnabled" boolean,
        "schedule" text,
        "scheduleInitiatingActor" jsonb
      );
    `);
    await run(client);
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    client.release();
    await pool.end();
  }
}

async function addWorkflow(client: PoolClient, id: string, graph: object) {
  await client.query(`INSERT INTO "workflow_versions" VALUES ($1, $2::jsonb)`, [
    `version-${id}`,
    JSON.stringify(graph),
  ]);
  await client.query(
    `INSERT INTO "workflows" VALUES ($1, $2, true, '0 4 * * *', '{"userId":"user-1"}'::jsonb)`,
    [id, `version-${id}`],
  );
}

const withActions = (...actionIds: string[]) => ({
  edges: [],
  nodes: actionIds.map((actionId, index) => ({
    data: { config: { actionId, parameters: {} } },
    id: `node-${index}`,
    type: 'genfeedAction',
  })),
});

describe.skipIf(!connectionString)(
  'disable retired ad optimization schedules migration on PostgreSQL (#13403)',
  () => {
    it('stops only the workflows that use a retired action, and deletes nothing', async () => {
      await inSchema(async (client) => {
        await addWorkflow(
          client,
          'installed',
          withActions('ads.optimization.load-config'),
        );
        await addWorkflow(
          client,
          'mixed',
          withActions('ads.credentials.discover', 'ads.optimization.analyze'),
        );
        await addWorkflow(
          client,
          'ad-sync',
          withActions('ads.credentials.discover', 'workflow.for-each'),
        );
        await addWorkflow(client, 'no-graph', { nodes: null });

        // Twice: an interrupted deploy can apply it again.
        await client.query(migration);
        await client.query(migration);

        const { rows } = await client.query(
          `SELECT "id", "isScheduleEnabled" AS "isOn", "schedule",
                  "scheduleInitiatingActor" IS NOT NULL AS "hasActor"
           FROM "workflows" ORDER BY "id"`,
        );
        const schedule = '0 4 * * *';
        expect(rows).toEqual([
          { hasActor: true, id: 'ad-sync', isOn: true, schedule },
          { hasActor: false, id: 'installed', isOn: false, schedule },
          { hasActor: false, id: 'mixed', isOn: false, schedule },
          { hasActor: true, id: 'no-graph', isOn: true, schedule },
        ]);
      });
    });
  },
);
