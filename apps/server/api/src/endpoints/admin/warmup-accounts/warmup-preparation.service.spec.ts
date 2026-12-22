import type { BrandDataMapper } from '@api/collections/brands/services/brand-data.mapper';
import { BrandKitAssetsService } from '@api/collections/brands/services/brand-kit-assets.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { AdminWarmupAccountsService } from '@api/endpoints/admin/warmup-accounts/warmup-accounts.service';
import { WarmupPreparationService } from '@api/endpoints/admin/warmup-accounts/warmup-preparation.service';
import type { BrandScraperService } from '@api/services/brand-scraper/brand-scraper.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { IWarmupPreparation } from '@genfeedai/contracts/interfaces';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import type { Prisma, WarmupAccount } from '@genfeedai/prisma';
import type { ConfigService } from '@libs/config/config.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { ModuleRef } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock(
  '@api/endpoints/admin/warmup-accounts/warmup-workspace',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@api/endpoints/admin/warmup-accounts/warmup-workspace')
    >()),
    lockWarmup: vi.fn(),
    reconcileWarmupWorkspace: vi.fn().mockResolvedValue({
      balance: { balance: 500, heldAmount: 0, version: 1 },
    }),
    creditWarmupWallet: vi
      .fn()
      .mockResolvedValue({ id: 'grant-1', createdAt: new Date('2026-09-08') }),
  }),
);

function fixture(preparation: IWarmupPreparation = {}) {
  const account = {
    id: 'warmup-1',
    organizationId: 'org-1',
    brandId: 'brand-1',
    customerUserId: 'customer-1',
    operatorUserId: 'operator-1',
    status: 'PROVISIONED',
    auditEvents: [],
    diagnostics: { steps: [], preparation },
  } as unknown as WarmupAccount;
  const tx = {
    warmupAccount: {
      findFirst: vi.fn().mockResolvedValue(account),
      findFirstOrThrow: vi.fn().mockResolvedValue(account),
      update: vi.fn(),
    },
    workflowExecution: { findFirst: vi.fn().mockResolvedValue(null) },
    asset: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'starter-1' }),
      update: vi.fn(),
    },
    article: { findFirst: vi.fn().mockResolvedValue(null), update: vi.fn() },
    invitation: { updateMany: vi.fn() },
    member: { updateMany: vi.fn() },
  };
  const transactions = { open: 0 };
  const prisma = {
    ...tx,
    $transaction: vi.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => {
        transactions.open += 1;
        try {
          return await callback(tx);
        } finally {
          transactions.open -= 1;
        }
      },
    ),
  };
  const cache = {
    withLock: vi.fn((_key: string, operation: () => Promise<unknown>) =>
      operation(),
    ),
  };
  const brands = {
    crawlWebsiteBrandKitDraft: vi.fn(),
    applyBrandKitDraft: vi.fn().mockResolvedValue({
      status: 'accepted',
      appliedFields: ['description'],
    }),
    findOne: vi.fn().mockResolvedValue({ id: 'brand-1' }),
  };
  const assets = new BrandKitAssetsService(
    asPrismaService(prisma),
    {} as CacheInvalidationService,
    {
      uploadToS3: vi
        .fn()
        .mockResolvedValue({ size: 1024, contentType: 'image/png' }),
    } as unknown as FilesClientService,
    {} as ConfigService,
  );
  const workflows = {
    enqueueWorkflow: vi.fn().mockResolvedValue({ executionId: 'run-1' }),
  };
  const resume = vi.fn();
  const service = new WarmupPreparationService(
    asPrismaService(prisma),
    {
      get: vi.fn().mockResolvedValue(account),
    } as unknown as AdminWarmupAccountsService,
    brands as unknown as BrandsService,
    workflows as unknown as SystemWorkflowRunnerService,
    {
      get: () => ({ continueExistingExecution: resume }),
    } as unknown as ModuleRef,
    {} as BrandScraperService,
    {} as BrandDataMapper,
    assets,
    cache as unknown as CacheService,
  );
  return {
    account,
    tx,
    prisma,
    brands,
    workflows,
    resume,
    service,
    cache,
    transactions,
  };
}

const grant: NonNullable<IWarmupPreparation['grant']> = {
  amount: 500,
  actorUserId: 'operator-1',
  reason: 'Evaluation',
  grantedAt: '2026-09-08',
  transactionId: 'grant-1',
};

describe('warm-up preparation orchestration', () => {
  beforeEach(() => vi.clearAllMocks());

  it('rejects content authored through a different operator identity', async () => {
    const { service, brands } = fixture();
    await expect(
      service.prepare('warmup-1', 'other-operator', {
        action: 'preview-context',
        sourceUrl: 'https://example.com',
      }),
    ).rejects.toThrow('recorded preparation operator');
    expect(brands.crawlWebsiteBrandKitDraft).not.toHaveBeenCalled();
  });

  it('does not apply context after claim wins the lock', async () => {
    const { service, brands, tx, account } = fixture();
    tx.warmupAccount.findFirstOrThrow.mockResolvedValue({
      ...account,
      status: 'CLAIMED',
    });
    await expect(
      service.prepare('warmup-1', 'operator-1', {
        action: 'apply-context',
        contextDecisions: {
          fields: {
            description: {
              action: 'accept',
              value: 'Public company description',
            },
          },
        },
      }),
    ).rejects.toThrow('no longer in preparation');
    expect(brands.applyBrandKitDraft).not.toHaveBeenCalled();
  });

  it('applies reviewed context as the operator so the logo can be imported', async () => {
    const { service, brands } = fixture({
      context: { id: 'draft-1' } as IWarmupPreparation['context'],
    });
    const decisions = {
      fields: { description: { action: 'accept' as const, value: 'About us' } },
    };
    await service.prepare('warmup-1', 'operator-1', {
      action: 'apply-context',
      contextDecisions: decisions,
    });
    expect(brands.applyBrandKitDraft).toHaveBeenCalledWith(
      'brand-1',
      'org-1',
      decisions,
      'operator-1',
    );
  });

  it('requires an explicit reviewed context decision rather than automatic apply', async () => {
    const { service, brands, tx } = fixture();
    await expect(
      service.prepare('warmup-1', 'operator-1', { action: 'apply-context' }),
    ).rejects.toThrow('Select the imported context fields');
    expect(brands.applyBrandKitDraft).not.toHaveBeenCalled();
    expect(tx.warmupAccount.findFirst).toHaveBeenLastCalledWith({
      where: { id: 'warmup-1', organizationId: 'org-1', isDeleted: false },
      select: {
        auditEvents: true,
        diagnostics: true,
        organizationId: true,
        status: true,
      },
    });
    expect(tx.warmupAccount.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'warmup-1', organizationId: 'org-1', isDeleted: false },
      }),
    );
  });

  it('rejects replacing an existing promised grant with a different amount', async () => {
    const { service } = fixture({ grant });
    await expect(
      service.prepare('warmup-1', 'operator-1', {
        action: 'fund',
        amount: 1000,
        reason: 'Retry',
      }),
    ).rejects.toThrow('already configured');
  });

  it('does not generate before context has been reviewed', async () => {
    const { service, workflows } = fixture({ grant });
    await expect(
      service.prepare('warmup-1', 'operator-1', { action: 'starter-content' }),
    ).rejects.toThrow('Review brand context');
    expect(workflows.enqueueWorkflow).not.toHaveBeenCalled();
  });

  it('repairs a stalled starter beside an occupied master banner using the reviewed candidate', async () => {
    const candidate = {
      candidateId: 'banner:2',
      role: 'banner',
      sourceType: 'website',
      url: 'https://example.com/card.png',
      width: 1200,
      height: 630,
    } as const;
    const { service, brands, tx, workflows } = fixture({
      grant,
      contextReviewedAt: '2026-09-08',
      context: {
        assetCandidates: [candidate],
      } as IWarmupPreparation['context'],
      generation: {
        key: 'warmup:warmup-1:starter-article',
        status: 'running',
        assetCandidateId: candidate.candidateId,
        startedAt: new Date(Date.now() - 180000).toISOString(),
      },
    });
    tx.asset.findFirst.mockImplementation(async ({ where }) =>
      where.category === 'BANNER' && !where.origin ? { id: 'master' } : null,
    );
    await service.prepare('warmup-1', 'operator-1', { action: 'repair' });

    expect(brands.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'brand-1', organizationId: 'org-1' }),
    );
    expect(tx.asset.create.mock.calls[0][0].data).toMatchObject({
      category: 'WARMUP_STARTER',
      externalId: 'warmup-1',
      origin: candidate.url,
      parentBrandId: 'brand-1',
      parentOrgId: 'org-1',
      userId: 'operator-1',
    });
    expect(
      tx.warmupAccount.update.mock.calls[0][0].data.diagnostics.preparation
        .assetId,
    ).toBe('starter-1');
    expect(workflows.enqueueWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'warmup:warmup-1:starter-article',
      }),
      expect.anything(),
    );
  });

  it('queues exactly one private article with a durable key and the real operator', async () => {
    const { service, workflows } = fixture({
      grant,
      assetId: 'asset-1',
      contextReviewedAt: '2026-09-08',
    });
    await service.prepare('warmup-1', 'operator-1', {
      action: 'starter-content',
    });
    expect(workflows.enqueueWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'warmup:warmup-1:starter-article',
        organizationId: 'org-1',
        userId: 'operator-1',
        inputValues: {
          brandId: 'brand-1',
          dto: expect.objectContaining({
            category: 'linkedin-article',
            count: 1,
            generateHeaderImage: false,
          }),
        },
      }),
      expect.objectContaining({
        dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
      }),
    );
    expect(workflows.enqueueWorkflow).toHaveBeenCalledTimes(1);
  });

  it('imports the starter and queues the article with no database transaction open', async () => {
    const candidate = {
      candidateId: 'banner:2',
      role: 'banner',
      sourceType: 'website',
      url: 'https://example.com/card.png',
      width: 1200,
      height: 630,
    } as const;
    const { service, tx, workflows, transactions } = fixture({
      grant,
      contextReviewedAt: '2026-09-08',
      context: {
        assetCandidates: [candidate],
      } as IWarmupPreparation['context'],
    });
    const openAt: Record<string, number> = {};
    tx.asset.create.mockImplementation(async () => {
      openAt.import = transactions.open;
      return { id: 'starter-1' };
    });
    workflows.enqueueWorkflow.mockImplementation(async () => {
      openAt.enqueue = transactions.open;
      return { executionId: 'run-1' };
    });

    await service.prepare('warmup-1', 'operator-1', {
      action: 'starter-content',
      assetCandidateId: candidate.candidateId,
    });

    expect(openAt).toEqual({ import: 0, enqueue: 0 });
  });

  it('leaves a dispatch already in flight to finish instead of queueing again', async () => {
    const { service, workflows, cache } = fixture({
      grant,
      assetId: 'asset-1',
      contextReviewedAt: '2026-09-08',
      generation: {
        key: 'starter-key',
        status: 'running',
        startedAt: '2020-01-01T00:00:00.000Z',
      },
    });
    cache.withLock.mockResolvedValue(null);

    await service.prepare('warmup-1', 'operator-1', { action: 'repair' });

    expect(workflows.enqueueWorkflow).not.toHaveBeenCalled();
  });

  it('rejects a concurrent starter request when a durable operation already exists', async () => {
    const { service, workflows, tx, account } = fixture({
      grant,
      assetId: 'asset-1',
      contextReviewedAt: '2026-09-08',
    });
    tx.warmupAccount.findFirstOrThrow.mockResolvedValue({
      ...account,
      diagnostics: {
        preparation: { generation: { status: 'running', key: 'existing' } },
      },
    });
    await expect(
      service.prepare('warmup-1', 'operator-1', { action: 'starter-content' }),
    ).rejects.toThrow('already running');
    expect(workflows.enqueueWorkflow).not.toHaveBeenCalled();
  });

  it('refuses foreign or published starter identifiers', async () => {
    const { service, tx } = fixture();
    await expect(
      service.prepare('warmup-1', 'operator-1', {
        action: 'attach-starters',
        assetId: 'foreign-asset',
        articleId: 'foreign-article',
      }),
    ).rejects.toThrow('must belong');
    expect(tx.article.update).not.toHaveBeenCalled();
  });

  it('does not archive while a starter workflow can still write outputs', async () => {
    const { service, tx } = fixture({
      assetId: 'asset-1',
      generation: {
        key: 'starter-key',
        status: 'running',
        startedAt: new Date().toISOString(),
      },
    });
    await expect(
      service.prepare('warmup-1', 'operator-1', { action: 'archive' }),
    ).rejects.toThrow('Wait for generation');
    expect(tx.invitation.updateMany).not.toHaveBeenCalled();
  });

  it('preserves an existing queued workflow during repair instead of creating a replacement', async () => {
    const { service, tx, workflows } = fixture({
      generation: {
        key: 'starter-key',
        status: 'running',
        startedAt: '2020-01-01T00:00:00.000Z',
      },
    });
    tx.workflowExecution.findFirst.mockResolvedValue({
      id: 'existing-run',
      status: 'QUEUED',
      nodeResults: [],
    } as never);
    await service.prepare('warmup-1', 'operator-1', { action: 'repair' });
    expect(workflows.enqueueWorkflow).not.toHaveBeenCalled();
    expect(tx.warmupAccount.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          diagnostics: expect.objectContaining({
            preparation: expect.objectContaining({
              generation: expect.objectContaining({ key: 'starter-key' }),
            }),
          }),
        }),
      }),
    );
  });

  it('recovers a pre-queue interruption after the bounded lease instead of leaving it permanently running', async () => {
    const { service, tx, workflows } = fixture({
      grant,
      contextReviewedAt: '2026-09-08',
      assetId: 'asset-1',
      generation: {
        key: 'starter-key',
        status: 'running',
        startedAt: '2020-01-01T00:00:00.000Z',
      },
    });
    await service.prepare('warmup-1', 'operator-1', { action: 'repair' });
    const data = tx.warmupAccount.update.mock.calls[0][0].data as {
      diagnostics: Prisma.JsonObject;
    };
    expect(workflows.enqueueWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'starter-key' }),
      expect.objectContaining({
        dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
      }),
    );
    expect(data.diagnostics.preparation).toHaveProperty(
      'generation.key',
      'starter-key',
    );
  });
});
