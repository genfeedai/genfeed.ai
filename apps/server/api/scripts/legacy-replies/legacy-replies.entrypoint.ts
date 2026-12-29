/**
 * Moves replies stored as posts into comments (#13112). Run in this order, each
 * first without and then with `--live`:
 *
 *   copy   gives every such reply a comment and a pointer to it. Repeatable.
 *   hide   soft-deletes the originals. Refuses while a reply is not copied.
 *   undo   brings hidden originals back. Run it before going back to v0.3.42.
 *
 * See docs/deployment-data-upgrades.md.
 */
import process from 'node:process';
import { PrismaClient } from '@genfeedai/prisma';
import {
  createPrismaPgConfig,
  POSTGRES_CA_FILE_ENV_KEYS,
} from '@libs/prisma/prisma-pg-config';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client } from 'pg';
import { parseLegacyRepliesArgs, runLegacyReplies } from './run-legacy-replies';

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes('--validate-runtime')) {
    process.stdout.write('Legacy replies runtime ready\n');
    return;
  }
  const args = parseLegacyRepliesArgs(argv);
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required');
  const config = createPrismaPgConfig(databaseUrl, {
    caFilePaths: POSTGRES_CA_FILE_ENV_KEYS.map((key) => process.env[key]),
  });
  const prisma = new PrismaClient({ adapter: new PrismaPg(config) });
  const client = new Client(config);
  await client.connect();
  try {
    await runLegacyReplies(prisma, client, args, (line) =>
      process.stdout.write(`legacy-replies ${line}\n`),
    );
  } finally {
    await client.end();
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(
    `legacy-replies failed: ${error instanceof Error ? error.message : 'unknown'}\n`,
  );
  process.exitCode = 1;
});
