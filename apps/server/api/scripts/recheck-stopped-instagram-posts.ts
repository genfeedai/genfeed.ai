/**
 * Ask Instagram once more about the posts analytics was switched off for.
 *
 * Before removals were recorded (#12171), an Instagram answer such as "this
 * media does not exist" switched a post's analytics off for good, so it is
 * never collected again and cannot be found removed. This makes those posts due
 * again; the normal collection then decides. One that still fails for another
 * reason is switched off again.
 *
 * Nothing runs this automatically. Dry-run is the default, and an organization
 * is always required.
 *
 * Usage:
 *   bun run scripts/recheck-stopped-instagram-posts.ts --organization-id=<id>
 *   bun run scripts/recheck-stopped-instagram-posts.ts --organization-id=<id> --live
 *
 * Requires DATABASE_URL in the environment.
 */

import process from 'node:process';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  CredentialPlatform,
  TargetAnalyticsCollectionState,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { type Prisma, PrismaClient } from '@genfeedai/prisma';
import {
  createPrismaPgConfig,
  POSTGRES_CA_FILE_ENV_KEYS,
} from '@libs/prisma/prisma-pg-config';
import { Logger } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';

const logger = new Logger('RecheckStoppedInstagramPosts');

export interface RecheckArgs {
  isLive: boolean;
  organizationId: string;
}

export interface RecheckClient {
  post: {
    count(args: { where: Prisma.PostWhereInput }): Promise<number>;
    updateMany(args: {
      data: Prisma.PostUpdateManyMutationInput;
      where: Prisma.PostWhereInput;
    }): Promise<{ count: number }>;
  };
}

export function parseRecheckArgs(argv: readonly string[]): RecheckArgs {
  const prefix = '--organization-id=';
  let isLive = false;
  let organizationId = '';
  for (const arg of argv) {
    if (arg === '--live') {
      isLive = true;
    } else if (arg.startsWith(prefix)) {
      organizationId = arg.slice(prefix.length).trim();
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!organizationId) {
    throw new Error('--organization-id=<id> is required');
  }
  return { isLive, organizationId };
}

/**
 * Published posts the collector itself switched off. A post whose owner turned
 * analytics off has no such stored failure, so it stays off.
 */
export function stoppedInstagramPostsWhere(
  organizationId: string,
): Prisma.PostWhereInput {
  return scopedWhere(organizationId, {
    AND: [
      {
        analyticsCollectionError: {
          equals: 'analytics.collection_failed',
          path: ['code'],
        },
      },
      { analyticsCollectionError: { equals: false, path: ['isRetryable'] } },
    ],
    analyticsCollectionState: TargetAnalyticsCollectionState.FAILED,
    credentialId: { not: null },
    externalId: { not: null },
    isAnalyticsEnabled: false,
    parentId: null,
    platform: CredentialPlatform.INSTAGRAM,
    targetExecutionState: TargetExecutionState.PUBLISHED,
  });
}

export async function recheckStoppedInstagramPosts(
  prisma: RecheckClient,
  { isLive, organizationId }: RecheckArgs,
  now = new Date(),
): Promise<{ matched: number; updated: number }> {
  const where = stoppedInstagramPostsWhere(organizationId);
  const matched = await prisma.post.count({ where });
  if (!isLive) {
    return { matched, updated: 0 };
  }
  const { count } = await prisma.post.updateMany({
    data: { analyticsNextCollectAt: now, isAnalyticsEnabled: true },
    where,
  });
  return { matched, updated: count };
}

async function main(): Promise<void> {
  const args = parseRecheckArgs(process.argv.slice(2));
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required to recheck stopped posts.');
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg(
      createPrismaPgConfig(databaseUrl, {
        caFilePaths: POSTGRES_CA_FILE_ENV_KEYS.map((key) => process.env[key]),
      }),
    ),
    log: ['error'],
  });

  try {
    const report = await recheckStoppedInstagramPosts(prisma, args);
    logger.log(
      `Recheck report (${args.isLive ? 'LIVE' : 'DRY-RUN'}): ${JSON.stringify(report)}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (import.meta.main) {
  await main().catch((error: unknown) => {
    logger.error(
      'Recheck of stopped Instagram posts failed',
      error instanceof Error ? error.stack : String(error),
    );
    process.exit(1);
  });
}
