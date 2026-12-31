import {
  BRAND,
  createClipperIngestionWorld,
  FOREIGN_BRAND,
  ingestionUser,
  ORG,
  OTHER_ORG,
  USER,
} from '@api/collections/clipper-projects/services/clipper.world.testing';
import { YOUTUBE_DOWNLOAD_REFUSAL } from '@genfeedai/contracts/interfaces';

vi.unmock('@genfeedai/prisma');

describe('ClipperProjectIngestionService', () => {
  describe('retrying a failed source', () => {
    it('refuses a project made from a YouTube link and queues nothing', async () => {
      const world = createClipperIngestionWorld();
      world.failedSource({ artifact: undefined, kind: 'youtube' });

      await expect(
        world.service.retrySource(ingestionUser(), 'project-1'),
      ).rejects.toThrow(YOUTUBE_DOWNLOAD_REFUSAL);

      expect(world.jobs()).toEqual([]);
      expect(world.sourceOf()).toMatchObject({ retryCount: 0 });
    });

    it('queues the next attempt once', async () => {
      const world = createClipperIngestionWorld();
      world.failedSource();

      await expect(
        world.service.retrySource(ingestionUser(), 'project-1'),
      ).resolves.toMatchObject({
        batchJobId: 'clipper-analysis-project-1',
        estimatedClips: 6,
        status: 'queued',
      });
      await expect(
        world.service.retrySource(ingestionUser(), 'project-1'),
      ).rejects.toThrow('Only a failed clip source job');

      expect(world.only().status).toBe('pending');
      expect(world.sourceOf()).toMatchObject({
        retryCount: 1,
        status: 'queued',
      });
      expect(world.jobs()).toMatchObject([
        {
          canonicalId: 'clipper.analysis',
          job: { maxClips: 6, source: { retryCount: 1 } },
        },
      ]);
    });

    it('refuses when another attempt cannot help', async () => {
      const world = createClipperIngestionWorld();
      const message =
        'This video is longer than 360 minutes. Pick a shorter one.';
      world.failedSource({
        failure: {
          code: 'clip_source_too_long',
          message,
          retryable: false,
        },
      });

      await expect(
        world.service.retrySource(ingestionUser(), 'project-1'),
      ).rejects.toThrow(message);

      expect(world.jobs()).toEqual([]);
      expect(world.sourceOf()).toMatchObject({
        retryCount: 0,
        status: 'failed',
      });
    });

    it('queues generation again for a one-step upload', async () => {
      const world = createClipperIngestionWorld();
      world.failedSource({ flow: 'quick' }, { flow: 'quick', mode: 'raw-cut' });

      await world.service.retrySource(ingestionUser(), 'project-1');

      expect(world.jobs()).toMatchObject([
        { canonicalId: 'clipper.factory', job: { source: { retryCount: 1 } } },
      ]);
    });

    it('queues nothing when another retry claimed it first', async () => {
      const world = createClipperIngestionWorld();
      world.failedSource();
      world.hooks.onQuery = (statement) => {
        if (statement === 'clipperProject.updateMany') {
          world.only().status = 'pending';
        }
      };

      await expect(
        world.service.retrySource(ingestionUser(), 'project-1'),
      ).rejects.toThrow('already retried');

      expect(world.jobs()).toEqual([]);
    });

    it('stays retryable when the queue refuses the attempt', async () => {
      const world = createClipperIngestionWorld();
      world.failedSource();
      world.refuseQueue();

      await expect(
        world.service.retrySource(ingestionUser(), 'project-1'),
      ).rejects.toThrow('Queue unavailable');

      expect(world.only().status).toBe('failed');
      expect(world.sourceOf()).toMatchObject({
        retryCount: 0,
        status: 'failed',
      });
    });

    it('stops at the retry limit', async () => {
      const world = createClipperIngestionWorld();
      world.failedSource({ retryCount: 3 });

      await expect(
        world.service.retrySource(ingestionUser(), 'project-1'),
      ).rejects.toThrow('retry limit');

      expect(world.jobs()).toEqual([]);
    });

    it("does not retry another organization's project", async () => {
      const world = createClipperIngestionWorld();
      world.failedSource();

      await expect(
        world.service.retrySource(
          ingestionUser({ organizationId: OTHER_ORG }),
          'project-1',
        ),
      ).rejects.toThrow('not found');

      expect(world.only().status).toBe('failed');
    });
  });

  describe('drafts', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const draft = async (
      world: ReturnType<typeof createClipperIngestionWorld>,
    ) => {
      const { id } = await world.service.createDraft(ingestionUser(), {
        brandId: BRAND,
      });
      return String(id);
    };

    it('creates an organization draft with default settings', async () => {
      vi.useFakeTimers({
        now: new Date('2026-08-26T12:00:00.000Z'),
        toFake: ['Date'],
      });
      const world = createClipperIngestionWorld();

      await draft(world);

      expect(world.only()).toMatchObject({
        brandId: BRAND,
        config: {
          draft: {
            updatedAt: '2026-08-26T12:00:00.000Z',
          },
          name: 'Clip draft — 2026-08-26',
          settings: { maxClips: 10, minViralityScore: 50, mode: 'avatar' },
        },
        organizationId: ORG,
        status: 'draft',
        userId: USER,
      });
      expect(world.jobs()).toEqual([]);
    });

    it("refuses a draft for another organization's brand", async () => {
      const world = createClipperIngestionWorld();

      await expect(
        world.service.createDraft(ingestionUser(), { brandId: FOREIGN_BRAND }),
      ).rejects.toThrow('Brand');

      expect(world.projects()).toEqual([]);
    });
  });
});
