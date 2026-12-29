import {
  ContentPlansService,
  type CreateContentPlanInternal,
} from '@api/collections/content-plans/services/content-plans.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { ContentPlanStatus } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import {
  assertTenantScopedQuery,
  TenantIsolationError,
} from '@libs/prisma/tenant-guard';
import { BadRequestException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const ORG = 'org-1';
const BRAND = 'brand-1';
const PERIOD_START = new Date('2026-07-06T00:00:00.000Z');
const PERIOD_END = new Date('2026-07-13T00:00:00.000Z');

const provenance = {
  connectToSchedulePlatforms: ['linkedin'],
  corpusSourceIds: ['source-1'],
  harnessProfileId: 'profile-1',
  knowledgeReceipts: [],
  source: 'expert-first-system',
};

/**
 * The real plan service on an in-memory table. Each query passes the tenant
 * guard of the hosted product first, as the signed-in organization.
 */
function createPlansWorld() {
  const tables = createInMemoryTables({
    defaults: { contentPlan: { config: {}, executedCount: 0 } },
  });
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      onQuery: (statement, args) => {
        const [, operation] = statement.split('.');
        assertTenantScopedQuery({
          args,
          isCloud: true,
          model: 'ContentPlan',
          operation,
          tenantModelNames: new Set(['ContentPlan']),
        });
      },
    }) as object,
  );
  const service = new ContentPlansService(prisma, createMockLogger());
  const as = <T>(organizationId: string, work: () => Promise<T>): Promise<T> =>
    runWithTenantContext({ organizationId }, work);

  return {
    as,
    create: (columns: Partial<CreateContentPlanInternal> = {}) =>
      as(columns.organizationId ?? ORG, () =>
        service.createInternal({
          brandId: BRAND,
          createdBy: 'user-1',
          description: 'A week about cash flow',
          isDeleted: false,
          itemCount: 7,
          name: 'July',
          organizationId: ORG,
          periodEnd: PERIOD_END,
          periodStart: PERIOD_START,
          status: ContentPlanStatus.DRAFT,
          ...columns,
        }),
      ),
    read: (planId: string, organizationId = ORG) =>
      as(organizationId, () => service.getByIdOrFail(organizationId, planId)),
    rows: (): readonly Row[] => tables.table('contentPlan'),
    service,
  };
}

describe('ContentPlansService', () => {
  let world: ReturnType<typeof createPlansWorld>;
  let planId: string;

  beforeEach(async () => {
    vi.useFakeTimers({ now: new Date('2026-07-06T08:00:00.000Z') });
    world = createPlansWorld();
    planId = String((await world.create()).id);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads back a plan as it was created', async () => {
    const seeds = {
      advertiserIds: ['advertiser-1'],
      isColdStart: true,
      isImportedHistoryIncluded: true,
      isPatternsIncluded: false,
      sourceIds: [],
    };
    const { id } = await world.create({
      seeds,
      status: ContentPlanStatus.ACTIVE,
    });

    expect(await world.read(String(id))).toMatchObject({
      brand: BRAND,
      createdBy: 'user-1',
      description: 'A week about cash flow',
      executedCount: 0,
      itemCount: 7,
      label: 'July',
      name: 'July',
      organization: ORG,
      periodEnd: PERIOD_END,
      periodStart: PERIOD_START,
      provenance: null,
      seeds,
      status: ContentPlanStatus.ACTIVE,
    });
  });

  it('reads a row without settings as an empty draft with its label', async () => {
    Object.assign(world.rows()[0], { config: {}, label: 'Old plan' });

    expect(await world.read(planId)).toMatchObject({
      description: null,
      itemCount: 0,
      name: 'Old plan',
      seeds: null,
      status: ContentPlanStatus.DRAFT,
    });
  });

  describe('when a plan is edited', () => {
    const edit = (changes: Parameters<ContentPlansService['patch']>[1]) =>
      world.as(ORG, () =>
        world.service.patch(planId, { organizationId: ORG, ...changes }),
      );

    it('changes what the edit names and keeps the rest', async () => {
      await edit({
        description: 'A week about hiring',
        name: 'Hiring week',
        periodEnd: '2026-07-20T00:00:00.000Z',
        periodStart: '2026-07-14T00:00:00.000Z',
      });
      await edit({ status: ContentPlanStatus.ACTIVE });

      expect(await world.read(planId)).toMatchObject({
        description: 'A week about hiring',
        itemCount: 7,
        label: 'Hiring week',
        name: 'Hiring week',
        periodEnd: new Date('2026-07-20T00:00:00.000Z'),
        periodStart: new Date('2026-07-14T00:00:00.000Z'),
        status: ContentPlanStatus.ACTIVE,
      });
    });

    it('refuses a brand the plan does not belong to', async () => {
      await expect(
        edit({ brandId: 'brand-2', name: 'Taken' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect((await edit({ brandId: BRAND, name: 'Mine' })).name).toBe('Mine');
    });

    it('refuses an edit that does not say which organization it is for', async () => {
      await expect(
        edit({ name: 'Taken', organizationId: undefined }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect((await world.read(planId)).name).toBe('July');
    });
  });

  it('records what shaped a plan next to its settings', async () => {
    await world.as(ORG, () =>
      world.service.recordProvenance(ORG, planId, provenance),
    );

    expect(await world.read(planId)).toMatchObject({
      itemCount: 7,
      name: 'July',
      provenance,
    });
  });

  it('pauses a plan with the price it waits for', async () => {
    await world.as(ORG, () => world.service.pauseForUsage(ORG, planId, 8));

    expect(await world.read(planId)).toMatchObject({
      config: { pausedRequiredCredits: 8 },
      itemCount: 7,
      status: ContentPlanStatus.PAUSED,
    });
  });

  it('changes the status only for the brand that is named', async () => {
    const setStatus = (brandId?: string) =>
      world.as(ORG, () =>
        world.service.updateStatus(
          ORG,
          planId,
          ContentPlanStatus.EXECUTING,
          brandId,
        ),
      );

    await expect(setStatus('brand-2')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect((await world.read(planId)).status).toBe(ContentPlanStatus.DRAFT);

    await setStatus(BRAND);
    expect(await world.read(planId)).toMatchObject({
      itemCount: 7,
      status: ContentPlanStatus.EXECUTING,
    });
  });

  it('counts every item that finishes at the same moment', async () => {
    const count = (brandId?: string) =>
      world.service.incrementExecutedCount(ORG, planId, brandId);
    await world.as(ORG, () =>
      Promise.all([count(), count(), count(BRAND), count('brand-2')]),
    );

    expect((await world.read(planId)).executedCount).toBe(3);
  });

  it('leaves the other plans of the brand alone', async () => {
    const { id } = await world.create({ itemCount: 3, name: 'August' });
    const other = String(id);
    const before = await world.read(planId);

    await world.as(ORG, async () => {
      await world.service.patch(other, { name: 'New', organizationId: ORG });
      await world.service.incrementExecutedCount(ORG, other);
    });

    expect(await world.read(planId)).toEqual(before);
    expect(await world.read(other)).toMatchObject({
      executedCount: 1,
      itemCount: 3,
      name: 'New',
    });
  });

  it('no longer finds, edits or counts a deleted plan', async () => {
    const remove = (brandId?: string) =>
      world.as(ORG, () => world.service.softDelete(ORG, planId, brandId));

    await expect(remove('brand-2')).rejects.toBeInstanceOf(NotFoundException);
    await remove(BRAND);

    await expect(world.read(planId)).rejects.toBeInstanceOf(NotFoundException);
    await expect(remove()).rejects.toBeInstanceOf(NotFoundException);
    await world.as(ORG, () =>
      world.service.incrementExecutedCount(ORG, planId),
    );
    expect(world.rows()).toMatchObject([{ executedCount: 0, isDeleted: true }]);
  });

  describe('when the plans of a brand are listed', () => {
    const list = (page: number, limit = 2) =>
      world.as(ORG, () =>
        world.service.listByBrand(ORG, BRAND, {
          limit,
          page,
          skip: (page - 1) * limit,
        }),
      );

    it('gives the newest first, one page at a time, with the total', async () => {
      vi.setSystemTime(new Date('2026-07-07T08:00:00.000Z'));
      // Two plans of the same moment keep one order on every page.
      await world.create({ name: 'August' });
      await world.create({ name: 'September' });

      const first = await list(1);
      const second = await list(2);

      expect(first).toMatchObject({
        limit: 2,
        page: 1,
        totalDocs: 3,
        totalPages: 2,
      });
      expect(first.docs.map(({ name }) => name)).toEqual([
        'September',
        'August',
      ]);
      expect(second.page).toBe(2);
      expect(second.docs.map(({ name }) => name)).toEqual(['July']);
    });

    it('leaves out other brands, other organizations and deleted plans', async () => {
      await world.create({ brandId: 'brand-2' });
      await world.create({ organizationId: 'org-2' });
      await world.create({ isDeleted: true });

      const { docs, totalDocs } = await list(1, 10);

      expect(docs.map(({ id }) => id)).toEqual([planId]);
      expect(totalDocs).toBe(1);
    });
  });

  describe('for another organization', () => {
    const attempts: [string, (org: string) => Promise<unknown>][] = [
      ['read', (org) => world.service.getByIdOrFail(org, planId)],
      [
        'edit',
        (org) =>
          world.service.patch(planId, { name: 'Taken', organizationId: org }),
      ],
      ['pause', (org) => world.service.pauseForUsage(org, planId, 8)],
      [
        'explain',
        (org) => world.service.recordProvenance(org, planId, provenance),
      ],
      [
        'run',
        (org) =>
          world.service.updateStatus(org, planId, ContentPlanStatus.EXECUTING),
      ],
      ['delete', (org) => world.service.softDelete(org, planId)],
    ];

    it.each(attempts)('does not %s the plan', async (_name, attempt) => {
      const before = structuredClone(world.rows());

      await expect(
        world.as('org-2', () => attempt('org-2')),
      ).rejects.toBeInstanceOf(NotFoundException);
      // The guard also stops a caller that names the owner's organization.
      await expect(
        world.as('org-2', () => attempt(ORG)),
      ).rejects.toBeInstanceOf(TenantIsolationError);

      expect(world.rows()).toEqual(before);
    });

    it('does not count an item on the plan', async () => {
      await world.as('org-2', () =>
        world.service.incrementExecutedCount('org-2', planId),
      );

      expect((await world.read(planId)).executedCount).toBe(0);
    });
  });
});
