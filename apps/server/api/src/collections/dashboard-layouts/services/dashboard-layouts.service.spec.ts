import { DashboardLayoutsService } from '@api/collections/dashboard-layouts/services/dashboard-layouts.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { guardTenant } from '@api/shared/testing/guard-tenant';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { HttpStatus } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const ORG = 'org-1';
const OTHER_ORG = 'org-2';
const BRAND = 'brand-1';
const OTHER_BRAND = 'brand-2';
const PAGE = 'workspace-overview';
const EMPTY = { blocks: [] };

const heading = (text: string) => ({
  id: 'heading',
  text,
  type: 'section_header',
});

/**
 * Two organizations and their brands. The layouts and the check of their
 * documents are the real code on in-memory tables, behind the tenant guard of
 * the hosted product. The cache is a fake that forgets what it is told to.
 */
function createWorld() {
  const failures = new Map<string, Error>();
  const tables = createInMemoryTables({
    defaults: { dashboardLayout: { version: 1 } },
    unique: { dashboardLayout: ['organizationId', 'brandId', 'pageKey'] },
  });
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      onQuery: (statement, args) => {
        guardTenant(statement, args);
        const failure = failures.get(statement);
        if (failure) throw failure;
      },
    }) as object,
  );
  /** The tags of each cached answer, by key. */
  const cached = new Map<string, string[]>();
  const service = new DashboardLayoutsService(prisma, createMockLogger(), {
    invalidate: async (...keys: string[]) => {
      for (const key of keys) cached.delete(key);
    },
    invalidateByTags: async (tags: string[]) => {
      for (const [key, own] of cached)
        if (own.some((tag) => tags.includes(tag))) cached.delete(key);
    },
  } as unknown as CacheInvalidationService);

  for (const [id, organizationId] of [
    [BRAND, ORG],
    [OTHER_BRAND, ORG],
    ['brand-of-org-2', OTHER_ORG],
  ])
    tables.insert('brand', { id, organizationId });
  tables.insert('brand', {
    id: 'deleted-brand',
    isDeleted: true,
    organizationId: ORG,
  });

  const as = <T>(organizationId: string, work: () => Promise<T>): Promise<T> =>
    runWithTenantContext({ organizationId }, work);
  type Layout = Parameters<DashboardLayoutsService['upsertForPage']>[1];
  return {
    /** What is still cached; every world starts with the same answers. */
    cached: () => [...cached.keys()],
    failures,
    fillCache: (layoutId: string) => {
      cached.set(`dashboardLayouts:list:${ORG}`, []);
      cached.set(`dashboardLayouts:single:${layoutId}`, []);
      cached.set('answer-of-a-controller', ['dashboardLayouts']);
      cached.set(`dashboardLayouts:list:${OTHER_ORG}`, []);
      cached.set('answer-about-posts', ['posts']);
    },
    find: ({ brandId = BRAND, organizationId = ORG, pageKey = PAGE } = {}) =>
      as(organizationId, () =>
        service.findForPage(brandId, organizationId, pageKey),
      ),
    layouts: (): readonly Row[] => tables.table('dashboardLayout'),
    remove: (id: string, organizationId: string = ORG) =>
      as(organizationId, () => service.removeScoped(id, organizationId)),
    save: (layout: Partial<Layout> = {}, organizationId: string = ORG) =>
      as(organizationId, () =>
        service.upsertForPage(organizationId, {
          brandId: BRAND,
          document: EMPTY,
          ...layout,
        }),
      ),
  };
}

/** What another part of the product cached stays. */
const UNRELATED = [`dashboardLayouts:list:${OTHER_ORG}`, 'answer-about-posts'];

describe('DashboardLayoutsService', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
  });

  describe('saving a layout', () => {
    it('stores the layout of the overview page unless another page is named', async () => {
      const overview = await world.save({
        document: { blocks: [heading('Overview')] },
      });
      const analytics = await world.save({
        document: { blocks: [heading('Analytics')] },
        pageKey: 'analytics',
        version: 3,
      });

      expect(world.layouts()).toEqual([overview, analytics]);
      expect(overview).toMatchObject({
        brandId: BRAND,
        document: { blocks: [heading('Overview')] },
        isDeleted: false,
        organizationId: ORG,
        pageKey: PAGE,
        version: 1,
      });
      expect(analytics).toMatchObject({ pageKey: 'analytics', version: 3 });
    });

    it('stores where the numbers come from, not the numbers', async () => {
      await world.save({
        document: {
          blocks: [
            {
              id: 'views',
              sourceKey: 'totalViews',
              title: 'Views',
              type: 'metric_card',
              value: '1,234',
            },
          ],
        },
      });
      expect(world.layouts()[0].document).toMatchObject({
        blocks: [{ sourceKey: 'totalViews', value: '' }],
      });
    });

    it('replaces the layout of the page and keeps its version unless given', async () => {
      const first = await world.save({ version: 2 });
      await world.save({ document: { blocks: [heading('New')] } });
      expect(world.layouts()).toMatchObject([
        {
          document: { blocks: [heading('New')] },
          id: first.id,
          version: 2,
        },
      ]);
      await world.save({ version: 4 });
      expect(world.layouts()).toMatchObject([{ version: 4 }]);
    });

    it('brings back the layout of a page that was reset', async () => {
      const { id } = await world.save();
      await world.remove(id);
      await world.save({ document: { blocks: [heading('Again')] } });
      expect(world.layouts()).toHaveLength(1);
      expect(await world.find()).toMatchObject({
        document: { blocks: [heading('Again')] },
        id,
      });
    });

    it.each([
      ['of another organization', 'brand-of-org-2'],
      ['that was deleted', 'deleted-brand'],
      ['that does not exist', 'no-brand'],
    ])('stores nothing for a brand %s', async (_which, brandId) => {
      world.fillCache('layout');
      const before = world.cached();
      await expect(world.save({ brandId })).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
      });
      expect(world.layouts()).toEqual([]);
      expect(world.cached()).toEqual(before);
    });

    it.each<[string, string, Record<string, unknown>]>([
      [
        'has a block that is none',
        'invalid_document',
        { blocks: ['not-a-block'] },
      ],
      [
        'has a number without a known source',
        'invalid_props',
        {
          blocks: [
            { id: 'views', title: 'Views', type: 'metric_card', value: '1' },
          ],
        },
      ],
      [
        'is too large',
        'document_too_large',
        { blocks: [heading('x'.repeat(1_000_000))] },
      ],
    ])(
      'keeps the last layout when the new one %s',
      async (_why, code, document) => {
        const saved = await world.save({
          document: { blocks: [heading('Good')] },
        });
        world.fillCache(saved.id);
        const before = world.cached();
        await expect(world.save({ document })).rejects.toMatchObject({
          response: { source: { parameter: [{ code }] } },
          status: HttpStatus.UNPROCESSABLE_ENTITY,
        });
        expect(world.layouts()).toEqual([saved]);
        expect(world.cached()).toEqual(before);
      },
    );
  });

  describe('reading a layout', () => {
    it('finds the layout of one page of one brand', async () => {
      const saved = await world.save();
      expect(await world.find()).toMatchObject({ id: saved.id });
      expect(await world.find({ pageKey: 'analytics' })).toBeNull();
      expect(await world.find({ brandId: OTHER_BRAND })).toBeNull();
      expect(await world.find({ organizationId: OTHER_ORG })).toBeNull();
    });
  });

  describe('resetting a page', () => {
    it('removes and returns its layout, and no other', async () => {
      const { id } = await world.save();
      await world.save({ pageKey: 'analytics' });
      expect(await world.remove(id)).toMatchObject({ id, isDeleted: true });
      expect(await world.find()).toBeNull();
      expect(await world.find({ pageKey: 'analytics' })).not.toBeNull();
    });

    it('does nothing to the layout of another organization, nor twice', async () => {
      const { id } = await world.save();
      world.fillCache(id);
      const before = world.cached();
      expect(await world.remove(id, OTHER_ORG)).toBeNull();
      expect(await world.find()).toMatchObject({ id });
      expect(world.cached()).toEqual(before);

      await world.remove(id);
      world.fillCache(id);
      expect(await world.remove(id)).toBeNull();
      expect(world.cached()).toHaveLength(before.length);
    });
  });

  describe('the cached answers', () => {
    it('are forgotten when a layout is saved or removed', async () => {
      const { id } = await world.save();
      world.fillCache(id);
      await world.save();
      expect(world.cached()).toEqual(UNRELATED);

      world.fillCache(id);
      await world.remove(id);
      expect(world.cached().sort()).toEqual([...UNRELATED].sort());
    });

    it('stay when the layout cannot be stored', async () => {
      world.fillCache('layout');
      const before = world.cached();
      world.failures.set(
        'dashboardLayout.upsert',
        new Error('Database is away'),
      );
      await expect(world.save()).rejects.toThrow('Database is away');
      expect(world.cached()).toEqual(before);
    });
  });
});
