import { ContentPlansService } from '@api/collections/content-plans/services/content-plans.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ContentPlanStatus } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import {
  assertTenantScopedQuery,
  TenantIsolationError,
} from '@libs/prisma/tenant-guard';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('ContentPlansService.patch', () => {
  const organizationId = 'org-1';
  const planId = 'plan-1';
  const findFirst = vi.fn();
  const update = vi.fn();
  const service = new ContentPlansService(
    asPrismaService({ contentPlan: { findFirst, update } }),
    createMockLogger(),
  );

  beforeEach(() => {
    findFirst.mockReset();
    update.mockReset();
  });

  it('scopes the lookup to organizationId and never the organization alias', async () => {
    const existing = {
      config: { name: 'Plan' },
      createdById: 'user-1',
      id: planId,
      label: 'Plan',
      organizationId,
    };
    findFirst.mockResolvedValue(existing);
    update.mockResolvedValue({
      ...existing,
      config: { name: 'Renamed', status: ContentPlanStatus.DRAFT },
      label: 'Renamed',
    });

    await service.patch(planId, {
      name: 'Renamed',
      organizationId,
    });

    expect(findFirst).toHaveBeenCalledWith({
      where: {
        id: planId,
        isDeleted: false,
        organizationId,
      },
    });
  });

  it('fails closed when organizationId is missing', async () => {
    await expect(
      service.patch(planId, {
        name: 'Renamed',
        organization: organizationId,
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(findFirst).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});

describe('ContentPlansService.incrementExecutedCount', () => {
  it('increments the scalar column atomically instead of a JSON RMW', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const service = new ContentPlansService(
      {
        contentPlan: {
          updateMany,
        },
      } as never,
      { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
    );

    await service.incrementExecutedCount('org-1', 'plan-1', 'brand-1');

    expect(updateMany).toHaveBeenCalledWith({
      data: { executedCount: { increment: 1 } },
      where: {
        brandId: 'brand-1',
        id: 'plan-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
  });
});

describe('ContentPlansService.pauseForUsage', () => {
  const findFirst = vi.fn();
  const update = vi.fn(({ data }) =>
    Promise.resolve({ ...data, id: 'plan-1', organizationId: 'org-1' }),
  );
  const service = new ContentPlansService(
    asPrismaService({ contentPlan: { findFirst, update } }),
    createMockLogger(),
  );

  it('keeps the plan and records the price it waits for', async () => {
    findFirst.mockResolvedValue({
      config: { itemCount: 7, status: ContentPlanStatus.EXECUTING },
      id: 'plan-1',
      organizationId: 'org-1',
    });

    await expect(
      service.pauseForUsage('org-1', 'plan-1', 8),
    ).resolves.toMatchObject({
      config: { pausedRequiredCredits: 8 },
      itemCount: 7,
      status: ContentPlanStatus.PAUSED,
    });
  });

  it('does not pause a plan of another organization', async () => {
    findFirst.mockResolvedValue(null);

    await expect(
      service.pauseForUsage('org-2', 'plan-1', 8),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('ContentPlansService.recordProvenance', () => {
  const organizationId = 'org-1';
  const planId = 'plan-1';
  const findFirst = vi.fn();
  const update = vi.fn();
  const service = new ContentPlansService(
    asPrismaService({ contentPlan: { findFirst, update } }),
    createMockLogger(),
  );

  const provenance = {
    connectToSchedulePlatforms: ['linkedin'],
    corpusSourceIds: ['source-1'],
    harnessProfileId: 'profile-1',
    knowledgeReceipts: [],
    source: 'expert-first-system',
  };

  beforeEach(() => {
    findFirst.mockReset();
    update.mockReset();
  });

  it('merges provenance into the plan config without dropping existing keys', async () => {
    findFirst.mockResolvedValue({
      config: { itemCount: 7, name: 'First content system' },
      id: planId,
      organizationId,
    });
    update.mockImplementation(({ data }) =>
      Promise.resolve({ config: data.config, id: planId, organizationId }),
    );

    const plan = await service.recordProvenance(
      organizationId,
      planId,
      provenance,
    );

    expect(update).toHaveBeenCalledWith({
      data: {
        config: {
          itemCount: 7,
          name: 'First content system',
          provenance,
        },
      },
      where: { id: planId, isDeleted: false, organizationId },
    });
    expect(plan.provenance).toEqual(provenance);
  });

  it('refuses to write provenance onto another organization plan', async () => {
    findFirst.mockResolvedValue(null);

    await expect(
      service.recordProvenance(organizationId, planId, provenance),
    ).rejects.toThrow();
    expect(update).not.toHaveBeenCalled();
  });
});

describe('ContentPlansService CLOUD tenant guard', () => {
  const organizationId = 'org-1';
  const planId = 'plan-1';
  const existing = {
    config: { name: 'Plan', status: ContentPlanStatus.DRAFT },
    createdById: 'user-1',
    id: planId,
    label: 'Plan',
    organizationId,
  };
  const findFirst = vi.fn();
  const update = vi.fn();
  const service = new ContentPlansService(
    asPrismaService({ contentPlan: { findFirst, update } }),
    createMockLogger(),
  );

  function guard(operation: string, args: unknown): void {
    assertTenantScopedQuery({
      args,
      isCloud: true,
      model: 'ContentPlan',
      operation,
      tenantModelNames: new Set(['ContentPlan']),
    });
  }

  beforeEach(() => {
    findFirst.mockReset();
    update.mockReset();
    findFirst.mockImplementation(async (args: unknown) => {
      guard('findFirst', args);
      return existing;
    });
    update.mockImplementation(
      async (args: { data: Record<string, unknown> }) => {
        guard('update', args);
        return { ...existing, ...args.data };
      },
    );
  });

  it('patch writes with the organization in the where', async () => {
    await runWithTenantContext({ organizationId }, () =>
      service.patch(planId, { name: 'Renamed', organizationId }),
    );

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: planId, isDeleted: false, organizationId },
      }),
    );
  });

  it('updateStatus writes with the organization in the where', async () => {
    await runWithTenantContext({ organizationId }, () =>
      service.updateStatus(organizationId, planId, ContentPlanStatus.EXECUTING),
    );

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: planId, isDeleted: false, organizationId },
      }),
    );
  });

  it('softDelete writes with the organization in the where', async () => {
    await runWithTenantContext({ organizationId }, () =>
      service.softDelete(organizationId, planId),
    );

    expect(update).toHaveBeenCalledWith({
      data: { isDeleted: true },
      where: { id: planId, isDeleted: false, organizationId },
    });
  });

  it('rejects a plan write that targets another tenant', async () => {
    await expect(
      runWithTenantContext({ organizationId: 'org-other' }, () =>
        service.updateStatus(
          organizationId,
          planId,
          ContentPlanStatus.EXECUTING,
        ),
      ),
    ).rejects.toBeInstanceOf(TenantIsolationError);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('ContentPlansService.listByBrand', () => {
  it('returns one tenant-scoped page with a total from the same filter', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        config: { name: 'Plan' },
        id: 'plan-1',
        label: 'Plan',
        organizationId: 'org-1',
      },
    ]);
    const count = vi.fn().mockResolvedValue(31);
    const service = new ContentPlansService(
      asPrismaService({ contentPlan: { count, findMany } }),
      createMockLogger(),
    );

    const result = await service.listByBrand('org-1', 'brand-1', {
      limit: 15,
      page: 3,
      skip: 30,
    });

    const where = {
      brandId: 'brand-1',
      isDeleted: false,
      organizationId: 'org-1',
    };
    expect(findMany).toHaveBeenCalledWith({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: 30,
      take: 15,
      where,
    });
    expect(count).toHaveBeenCalledWith({ where });
    expect(result).toMatchObject({
      limit: 15,
      page: 3,
      totalDocs: 31,
      totalPages: 3,
    });
    expect(result.docs).toHaveLength(1);
  });
});
