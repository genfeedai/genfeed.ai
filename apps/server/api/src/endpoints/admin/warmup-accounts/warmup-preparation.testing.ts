import type { BrandDataMapper } from '@api/collections/brands/services/brand-data.mapper';
import { BrandKitAssetsService } from '@api/collections/brands/services/brand-kit-assets.service';
import type { BrandsService } from '@api/collections/brands/services/brands.service';
import type { InvitationService } from '@api/collections/members/services/invitation.service';
import type { RunSystemWorkflowInput } from '@api/collections/workflows/system-workflow-definition';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import type { PrepareWarmupAccountDto } from '@api/endpoints/admin/warmup-accounts/dto/prepare-warmup-account.dto';
import { AdminWarmupAccountsService } from '@api/endpoints/admin/warmup-accounts/warmup-accounts.service';
import {
  addReadyWarmup,
  createWarmupClient,
  createWarmupTables,
} from '@api/endpoints/admin/warmup-accounts/warmup-accounts.testing';
import { WarmupPreparationService } from '@api/endpoints/admin/warmup-accounts/warmup-preparation.service';
import { warmupDiagnostics } from '@api/endpoints/admin/warmup-accounts/warmup-workspace';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { BrandScraperService } from '@api/services/brand-scraper/brand-scraper.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import type { IWarmupPreparation } from '@genfeedai/contracts/interfaces';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { ModuleRef } from '@nestjs/core';

export const PREPARATION_NOW = new Date('2026-09-10T09:00:00.000Z');
export const STARTER_KEY = 'warmup:warmup-1:starter-article';
export const STARTER_CANDIDATE = {
  candidateId: 'banner:2',
  height: 630,
  label: 'Card',
  role: 'banner',
  sourceType: 'website',
  url: 'https://northstar.example/card.png',
  width: 1200,
};
export const PREPARATION_CONTEXT = {
  assetCandidates: [STARTER_CANDIDATE],
  diagnostics: [],
  evidence: [],
  id: 'draft-1',
} as unknown as NonNullable<IWarmupPreparation['context']>;

/** One account in preparation, with its services on in-memory tables. */
export function createPreparationWorld(preparation: IWarmupPreparation = {}) {
  const tables = createWarmupTables();
  /** Transactions that are open, and what the outside world saw of them. */
  const transactions = { open: 0, seen: [] as number[] };
  /** What someone else changes while a transaction waits for its lock. */
  const meanwhile: Array<() => unknown> = [];
  let isLocked = false;
  const client = createWarmupClient(
    tables,
    (key) => {
      isLocked = key === 'warmup:warmup-1';
      meanwhile.shift()?.();
    },
    (statement) => {
      if (statement === 'warmupAccount.update' && !isLocked)
        throw new Error('The account is written without its lock');
    },
  );
  const warmup = addReadyWarmup(tables, '1', preparation);
  const other = addReadyWarmup(tables, '2');
  const prisma = new Proxy(client as object, {
    get: (target, name) => {
      const value = Reflect.get(target, name);
      if (name !== '$transaction') return value;
      return async (work: (tx: unknown) => unknown) => {
        transactions.open++;
        try {
          return await value((tx: unknown) => {
            isLocked = false;
            return work(tx);
          });
        } finally {
          transactions.open--;
        }
      };
    },
  });
  const world = {
    ...warmup,
    /** What the brand service was asked to apply. */
    applied: [] as unknown[],
    applyResult: { appliedFields: ['description'], status: 'accepted' },
    crawled: { ...structuredClone(PREPARATION_CONTEXT) } as Row,
    held: new Set<string>(),
    imported: { contentType: 'image/png', size: 1024 },
    meanwhile,
    other,
    preparation: (): IWarmupPreparation =>
      warmupDiagnostics(warmup.account).preparation ?? {},
    queued: [] as Array<{ input: Row; options: unknown }>,
    resumed: [] as unknown[],
    scraped: [] as unknown[],
    table: tables.table,
    transactions,
    /** Finishes, fails or cancels the starter workflow. */
    addRun: (values: Row, nodes: Row[] = []) => {
      const run = tables.insert('workflowExecution', {
        id: 'run-1',
        idempotencyKey: STARTER_KEY,
        organizationId: 'org-1',
        userId: 'operator',
        ...values,
      });
      for (const node of nodes)
        tables.insert('workflowNodeResult', { executionId: run.id, ...node });
      return run;
    },
  };
  const cache = {
    withLock: async (key: string, work: () => Promise<unknown>, ttl = 0) => {
      if (!ttl) throw new Error('A lock must run out');
      if (world.held.has(key)) return null;
      world.held.add(key);
      try {
        return await work();
      } finally {
        world.held.delete(key);
      }
    },
  } as unknown as CacheService;
  const brands = {
    applyBrandKitDraft: async (...args: unknown[]) => {
      world.applied.push(args);
      return world.applyResult;
    },
    crawlWebsiteBrandKitDraft: async (
      brandId: string,
      organizationId: string,
      { url }: { url: string },
    ) => ({ ...structuredClone(world.crawled), brandId, organizationId, url }),
    findOne: async (where: Row) =>
      tables
        .table('brand')
        .find((row) =>
          Object.entries(where).every(([field, value]) => row[field] === value),
        ) ?? null,
  } as unknown as BrandsService;
  const files = {
    uploadToS3: async () => {
      transactions.seen.push(transactions.open);
      return world.imported;
    },
  } as unknown as FilesClientService;
  const workflows = {
    enqueueWorkflow: async (
      input: RunSystemWorkflowInput,
      options: unknown,
    ) => {
      transactions.seen.push(transactions.open);
      world.queued.push({ input: input as unknown as Row, options });
      return { executionId: 'run-1', status: 'QUEUED' };
    },
  } as unknown as SystemWorkflowRunnerService;
  const scraper = {
    detectUrlType: (url: string) =>
      url.includes('linkedin.com')
        ? { linkedinUrl: url }
        : url.includes('x.com')
          ? { xProfileUrl: url }
          : { websiteUrl: url },
    scrapeAllSources: async (sources: unknown) => {
      world.scraped.push(sources);
      return {};
    },
  } as unknown as BrandScraperService;
  const mapper = {
    mapMergedSources: (_merged: unknown, sourceUrl: string) => ({
      description: 'From the public profile',
      sourceUrl,
    }),
  } as unknown as BrandDataMapper;
  const service = new WarmupPreparationService(
    asPrismaService(prisma),
    new AdminWarmupAccountsService(
      asPrismaService(prisma),
      {
        getInvitation: async () => {
          throw new NotFoundException('Invitation');
        },
      } as unknown as InvitationService,
      createMockLogger(),
      cache,
    ),
    brands,
    workflows,
    {
      get: () => ({
        continueExistingExecution: async (...args: unknown[]) => {
          world.resumed.push(args);
        },
      }),
    } as unknown as ModuleRef,
    scraper,
    mapper,
    new BrandKitAssetsService(
      asPrismaService(prisma),
      {} as CacheInvalidationService,
      files,
      {} as ConfigService,
    ),
    cache,
  );
  return {
    ...world,
    prepare: (dto: PrepareWarmupAccountDto, actor = 'operator') =>
      service.prepare('warmup-1', actor, dto),
    world,
  };
}
