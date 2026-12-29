import { AdWatchedAdvertisersService } from '@api/collections/ad-watched-advertisers/services/ad-watched-advertisers.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import type { PaidCreativePlatform } from '@genfeedai/integrations/ads';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BadRequestException } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-09-10T09:00:00.000Z');
const TEN_MINUTES = 600_000;

function createWorld() {
  const tables = createInMemoryTables({
    // ad_watched_advertisers_org_brand_platform_handle_key
    unique: {
      adWatchedAdvertiser: [
        'organizationId',
        'brandId',
        'platform',
        'advertiserHandle',
      ],
    },
  });
  /** Set to let another request write the same watch first. */
  const race: { winner: Row | null } = { winner: null };
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      onQuery: (statement) => {
        if (statement !== 'adWatchedAdvertiser.create' || !race.winner) return;
        tables.insert('adWatchedAdvertiser', race.winner);
        race.winner = null;
      },
    }) as object,
  );
  tables.insert('brand', { id: 'brand-1', organizationId: 'org-1' });
  tables.insert('brand', { id: 'brand-2', organizationId: 'org-1' });
  tables.insert('brand', { id: 'brand-other', organizationId: 'org-2' });
  const addCredential = (id: string, values: Row) =>
    tables.insert('credential', {
      brandId: 'brand-1',
      id,
      organizationId: 'org-1',
      ...values,
    });
  const addWatch = (id: string, values: Row = {}) =>
    tables.insert('adWatchedAdvertiser', {
      advertiserHandle: 'nike',
      brandId: 'brand-1',
      id,
      lastAttemptedAt: null,
      organizationId: 'org-1',
      platform: 'meta',
      ...values,
    });
  const watches = () => tables.table('adWatchedAdvertiser');
  return {
    addCredential,
    addWatch,
    race,
    service: new AdWatchedAdvertisersService(prisma, createMockLogger()),
    watch: (id: string) => watches().find((row) => row.id === id),
    watches,
  };
}

const ids = (rows: unknown[]) => (rows as Row[]).map((row) => row.id);

describe('AdWatchedAdvertisersService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('watching an advertiser', () => {
    it('stores a new watch with only the fields a caller may set', async () => {
      const world = createWorld();

      await world.service.create({
        advertiserHandle: 'nike',
        brandId: 'brand-1',
        isDeleted: true,
        lastIngestionStatus: 'success',
        organizationId: 'org-1',
        platform: 'meta',
      } as never);

      expect(world.watches()).toEqual([
        expect.objectContaining({
          advertiserHandle: 'nike',
          brandId: 'brand-1',
          isDeleted: false,
          organizationId: 'org-1',
          platform: 'meta',
        }),
      ]);
      expect(world.watches()[0]).not.toHaveProperty('lastIngestionStatus');
    });

    it('updates the existing row when the handle is already watched', async () => {
      const world = createWorld();
      world.addWatch('watch-1');

      await expect(
        world.service.create({
          advertiserHandle: 'nike',
          advertiserName: 'Nike Inc',
          brandId: 'brand-1',
          organizationId: 'org-1',
          platform: 'meta',
        }),
      ).resolves.toMatchObject({ id: 'watch-1' });

      expect(world.watches()).toHaveLength(1);
      expect(world.watch('watch-1')).toMatchObject({
        advertiserName: 'Nike Inc',
      });
    });

    it('brings back a removed watch instead of adding a second one', async () => {
      const world = createWorld();
      world.addWatch('watch-1', { brandId: null, isDeleted: true });

      await expect(
        world.service.create({
          advertiserHandle: 'nike',
          organizationId: 'org-1',
          platform: 'meta',
        }),
      ).resolves.toMatchObject({ id: 'watch-1', isDeleted: false });

      expect(world.watches()).toHaveLength(1);
    });

    it.each([
      ['another brand', { brandId: 'brand-2', platform: 'meta' }],
      ['another platform', { brandId: 'brand-1', platform: 'tiktok' }],
    ])('keeps a separate row for %s', async (_name, values) => {
      const world = createWorld();
      world.addWatch('watch-1');

      await world.service.create({
        advertiserHandle: 'nike',
        organizationId: 'org-1',
        ...(values as { brandId: string; platform: PaidCreativePlatform }),
      });

      expect(world.watches()).toHaveLength(2);
    });

    it('leaves another organization watch of the same handle alone', async () => {
      const world = createWorld();
      world.addWatch('watch-other', {
        brandId: null,
        isDeleted: true,
        organizationId: 'org-2',
      });

      await world.service.create({
        advertiserHandle: 'nike',
        organizationId: 'org-1',
        platform: 'meta',
      });

      expect(world.watches()).toHaveLength(2);
      expect(world.watch('watch-other')).toMatchObject({ isDeleted: true });
    });

    it('takes over the row another request added at the same moment', async () => {
      const world = createWorld();
      world.race.winner = {
        advertiserHandle: 'nike',
        brandId: 'brand-1',
        id: 'watch-winner',
        organizationId: 'org-1',
        platform: 'meta',
      };

      await expect(
        world.service.create({
          advertiserHandle: 'nike',
          advertiserName: 'Nike Inc',
          brandId: 'brand-1',
          organizationId: 'org-1',
          platform: 'meta',
        }),
      ).resolves.toMatchObject({
        advertiserName: 'Nike Inc',
        id: 'watch-winner',
      });

      expect(world.watches()).toHaveLength(1);
    });

    it('stores an X handle in one spelling and refuses one X cannot have', async () => {
      const world = createWorld();

      await world.service.create({
        advertiserHandle: '  @Nike_Running ',
        organizationId: 'org-1',
        platform: 'x',
      });

      expect(world.watches()).toEqual([
        expect.objectContaining({ advertiserHandle: 'nike_running' }),
      ]);
      await expect(
        world.service.create({
          advertiserHandle: 'nike-running',
          organizationId: 'org-1',
          platform: 'x',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it.each([
      ['a platform that sells no watched ads', { platform: 'linkedin' }],
      ['no organization', { organizationId: '   ' }],
      ['a brand of another organization', { brandId: 'brand-other' }],
    ])('stores nothing for %s', async (_name, values) => {
      const world = createWorld();

      await expect(
        world.service.create({
          advertiserHandle: 'nike',
          organizationId: 'org-1',
          platform: 'meta',
          ...(values as { platform?: PaidCreativePlatform }),
        }),
      ).rejects.toThrow(BadRequestException);

      expect(world.watches()).toEqual([]);
    });

    it.each([
      ['another ad platform', { platform: 'FACEBOOK' }],
      ['another organization', { organizationId: 'org-2' }],
      ['another brand', { brandId: 'brand-2' }],
      ['a removed connection', { isDeleted: true }],
    ])('refuses a credential of %s', async (_name, values) => {
      const world = createWorld();
      world.addCredential('credential-1', {
        platform: 'TIKTOK_ADS',
        ...values,
      });

      await expect(
        world.service.create({
          advertiserHandle: 'nike',
          brandId: 'brand-1',
          credentialId: 'credential-1',
          organizationId: 'org-1',
          platform: 'tiktok',
        }),
      ).rejects.toThrow('credential not found');

      expect(world.watches()).toEqual([]);
    });

    it.each([
      ['youtube', 'GOOGLE_ADS', 'brand-1'],
      ['meta', 'FACEBOOK', null],
    ] as const)(
      'accepts for %s a %s credential of the brand or the whole organization',
      async (platform, stored, brandId) => {
        const world = createWorld();
        world.addCredential('credential-1', { brandId, platform: stored });

        await world.service.create({
          advertiserHandle: 'nike',
          brandId: 'brand-1',
          credentialId: 'credential-1',
          organizationId: 'org-1',
          platform,
        });

        expect(world.watches()).toEqual([
          expect.objectContaining({ credentialId: 'credential-1' }),
        ]);
      },
    );
  });

  describe('changing a watch', () => {
    const SCOPE = { brandId: 'brand-1', organizationId: 'org-1' };

    it('renames it without moving or removing it', async () => {
      const world = createWorld();
      world.addWatch('watch-1');

      await expect(
        world.service.patchScoped(
          'watch-1',
          {
            advertiserName: 'New Name',
            brandId: 'brand-2',
            isDeleted: true,
            organizationId: 'org-2',
          },
          SCOPE,
        ),
      ).resolves.toMatchObject({ advertiserName: 'New Name' });

      expect(world.watch('watch-1')).toMatchObject({
        brandId: 'brand-1',
        isDeleted: false,
        organizationId: 'org-1',
      });
    });

    it('removes it', async () => {
      const world = createWorld();
      world.addWatch('watch-1');

      await expect(
        world.service.removeScoped('watch-1', SCOPE),
      ).resolves.toMatchObject({ id: 'watch-1', isDeleted: true });

      expect(world.watch('watch-1')).toMatchObject({ isDeleted: true });
    });

    it.each([
      ['another organization', { organizationId: 'org-2' }],
      ['another brand', { brandId: 'brand-2' }],
    ])('does not touch a watch of %s', async (_name, values) => {
      const world = createWorld();
      world.addWatch('watch-1', values);

      await expect(
        world.service.patchScoped(
          'watch-1',
          { advertiserName: 'New Name' },
          SCOPE,
        ),
      ).resolves.toBeNull();
      await expect(
        world.service.removeScoped('watch-1', SCOPE),
      ).resolves.toBeNull();

      expect(world.watch('watch-1')).toMatchObject({ isDeleted: false });
      expect(world.watch('watch-1')).not.toHaveProperty('advertiserName');
    });

    it('cannot be done without saying whose it is', async () => {
      const world = createWorld();
      world.addWatch('watch-1');

      await expect(world.service.patch('watch-1', {})).rejects.toThrow(
        'use patchScoped',
      );
      await expect(world.service.remove('watch-1')).rejects.toThrow(
        'use removeScoped',
      );

      expect(world.watch('watch-1')).toMatchObject({ isDeleted: false });
    });
  });

  describe('looking watches up', () => {
    const createListed = () => {
      const world = createWorld();
      world.addWatch('meta-1');
      world.addWatch('meta-2', { brandId: 'brand-2' });
      world.addWatch('x-1', { platform: 'x' });
      world.addWatch('removed', {
        advertiserHandle: 'pepsi',
        isDeleted: true,
      });
      world.addWatch('other', { organizationId: 'org-2' });
      return world;
    };

    it('lists the active watches of the organization', async () => {
      const { service } = createListed();

      expect(ids(await service.findAllByAccount('org-1'))).toEqual([
        'meta-1',
        'meta-2',
        'x-1',
      ]);
      expect(ids(await service.findAllByAccount('org-1', 'brand-1'))).toEqual([
        'meta-1',
        'x-1',
      ]);
      expect(
        ids(await service.findAllByAccount('org-1', undefined, 'meta')),
      ).toEqual(['meta-1', 'meta-2']);
    });

    it('finds a watch by handle within the brand, hiding removed ones unless asked', async () => {
      const { service } = createListed();

      await expect(
        service.findByHandle('org-1', 'meta', 'Nike', 'brand-2'),
      ).resolves.toMatchObject({ id: 'meta-2' });
      await expect(
        service.findByHandle('org-1', 'meta', 'nike'),
      ).resolves.toBeNull();
      await expect(
        service.findByHandle('org-1', 'meta', 'pepsi', 'brand-1'),
      ).resolves.toBeNull();
      await expect(
        service.findByHandle('org-1', 'meta', 'pepsi', 'brand-1', {
          includeDeleted: true,
        }),
      ).resolves.toMatchObject({ id: 'removed' });
    });
  });

  describe('claiming a paid poll', () => {
    it('lets only one of two simultaneous requests through', async () => {
      const world = createWorld();
      world.addWatch('watch-1');

      const claims = await Promise.all([
        world.service.claimManualPoll('watch-1', 'org-1', TEN_MINUTES),
        world.service.claimManualPoll('watch-1', 'org-1', TEN_MINUTES),
      ]);

      expect(claims).toEqual([true, false]);
      expect(world.watch('watch-1')).toMatchObject({ lastAttemptedAt: NOW });
    });

    it('refuses until the cooldown has passed', async () => {
      const world = createWorld();
      world.addWatch('watch-1', { lastAttemptedAt: NOW });
      const claim = () =>
        world.service.claimManualPoll('watch-1', 'org-1', TEN_MINUTES);

      vi.setSystemTime(new Date(NOW.getTime() + TEN_MINUTES));
      await expect(claim()).resolves.toBe(false);
      vi.setSystemTime(new Date(NOW.getTime() + TEN_MINUTES + 1));
      await expect(claim()).resolves.toBe(true);
    });

    it('cannot be claimed for another organization', async () => {
      const world = createWorld();
      world.addWatch('watch-1');

      await expect(
        world.service.claimManualPoll('watch-1', 'org-2', TEN_MINUTES),
      ).resolves.toBe(false);

      expect(world.watch('watch-1')).toMatchObject({ lastAttemptedAt: null });
    });
  });

  describe('recording a poll', () => {
    const LAST_GOOD = {
      lastSnapshotId: 'snapshot-0',
      lastSnapshotRecordCount: 3,
      lastSuccessfulAt: new Date('2026-09-01T00:00:00.000Z'),
    };

    it('stores the new snapshot on success', async () => {
      const world = createWorld();
      world.addWatch('watch-1', {
        ...LAST_GOOD,
        lastIngestionErrorCode: 'old_error',
      });

      await expect(
        world.service.recordIngestionResult('watch-1', 'org-1', {
          freshnessState: 'fresh',
          recordCount: 12,
          snapshotId: 'snapshot-1',
          status: 'success',
        }),
      ).resolves.toMatchObject({ id: 'watch-1' });

      expect(world.watch('watch-1')).toMatchObject({
        freshnessState: 'fresh',
        lastAttemptedAt: NOW,
        lastIngestionErrorCode: null,
        lastIngestionStatus: 'success',
        lastSnapshotId: 'snapshot-1',
        lastSnapshotRecordCount: 12,
        lastSuccessfulAt: NOW,
      });
    });

    it.each([
      [
        'paid_creative_apify_token_missing',
        'paid_creative_apify_token_missing',
      ],
      ['Error: token sk-123 rejected', 'paid_creative_source_unavailable'],
    ])(
      'keeps the last good snapshot on failure and stores %s as a safe code',
      async (errorCode, stored) => {
        const world = createWorld();
        world.addWatch('watch-1', LAST_GOOD);

        await world.service.recordIngestionResult('watch-1', 'org-1', {
          errorCode,
          freshnessState: 'unavailable',
          recordCount: 0,
          snapshotId: 'snapshot-failed',
          status: 'unavailable',
        });

        expect(world.watch('watch-1')).toMatchObject({
          ...LAST_GOOD,
          lastAttemptedAt: NOW,
          lastIngestionErrorCode: stored,
          lastIngestionStatus: 'unavailable',
        });
      },
    );

    it('records nothing for a watch of another organization', async () => {
      const world = createWorld();
      world.addWatch('watch-1');

      await expect(
        world.service.recordIngestionResult('watch-1', 'org-2', {
          freshnessState: 'fresh',
          status: 'success',
        }),
      ).resolves.toBeNull();

      expect(world.watch('watch-1')).not.toHaveProperty('lastIngestionStatus');
    });
  });
});
