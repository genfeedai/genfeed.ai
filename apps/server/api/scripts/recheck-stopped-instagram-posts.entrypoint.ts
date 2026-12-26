import process from 'node:process';
import { PrismaClient } from '@genfeedai/prisma';
import {
  createPrismaPgConfig,
  POSTGRES_CA_FILE_ENV_KEYS,
} from '@libs/prisma/prisma-pg-config';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  formatRecheckReport,
  parseRecheckArgs,
  recheckStoppedInstagramPosts,
} from './recheck-stopped-instagram-posts';

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes('--validate-runtime')) {
    process.stdout.write('Instagram recheck runtime ready\n');
    return;
  }
  const args = parseRecheckArgs(argv);
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required');
  }
  const prisma = new PrismaClient({
    adapter: new PrismaPg(
      createPrismaPgConfig(databaseUrl, {
        caFilePaths: POSTGRES_CA_FILE_ENV_KEYS.map((key) => process.env[key]),
      }),
    ),
  });
  try {
    const report = await recheckStoppedInstagramPosts(prisma, args);
    for (const line of formatRecheckReport(report, args.isLive)) {
      process.stdout.write(`${line}\n`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(
    `Instagram recheck failed: ${error instanceof Error ? error.message : 'unknown'}\n`,
  );
  process.exitCode = 1;
});
