import { Client } from 'pg';

/**
 * Cloud hides modules an operator has not released. In this job-local database
 * the operator is the test: it turns release preview on for every organization,
 * the setting a platform admin flips, so the agent page opens for new work.
 */
export async function openReleasePreview(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set. Use `bun run test:e2e:twins`.');
  }
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query(
      'UPDATE organization_settings SET "isReleasePreviewEnabled" = true',
    );
  } finally {
    await client.end();
  }
}
