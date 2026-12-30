import {
  BRAND,
  createClipperIngestionWorld,
  FOREIGN_BRAND,
  ingestionUser,
  ORG,
  OTHER_ORG,
  USER,
  VIDEO_ID,
  WATCH_URL,
  YOUTUBE_URL,
} from '@api/collections/clipper-projects/services/clipper.world.testing';
import { ReferenceImageCategory } from '@genfeedai/contracts';

vi.unmock('@genfeedai/prisma');

describe('ClipperProjectIngestionService', () => {
  describe('analyzing a YouTube video', () => {
    it('creates a review project under the video title and queues analysis', async () => {
      const world = createClipperIngestionWorld();
      world.youtube.title = '  Source video title  ';

      const result = await world.service.analyzeYoutube(ingestionUser(), {
        brandId: BRAND,
        language: 'es',
        maxClips: 14,
        minViralityScore: 64,
        youtubeUrl: YOUTUBE_URL,
      });

      expect(world.youtube.titleRequests).toEqual([
        [
          'https://www.youtube.com/oembed',
          { params: { format: 'json', url: WATCH_URL }, timeout: 5000 },
        ],
      ]);
      const id = world.only().id;
      expect(result).toMatchObject({
        identity: { avatarId: 'avatar-brand', source: 'brand' },
        projectId: id,
        status: 'analyzing',
      });
      expect(world.only()).toMatchObject({
        brandId: BRAND,
        config: {
          language: 'es',
          name: 'Source video title',
          settings: {
            flow: 'review',
            maxClips: 14,
            minViralityScore: 64,
            mode: 'avatar',
          },
          source: { jobId: `clipper-analysis-${id}`, status: 'queued' },
          sourceVideoUrl: YOUTUBE_URL,
        },
        organizationId: ORG,
        status: 'pending',
        userId: USER,
      });
      expect(world.jobs()).toMatchObject([
        {
          canonicalId: 'clipper.analysis',
          job: {
            language: 'es',
            maxClips: 14,
            minViralityScore: 64,
            orgId: ORG,
            projectId: id,
            source: world.sourceOf(),
            userId: USER,
            youtubeUrl: YOUTUBE_URL,
          },
        },
      ]);
    });

    it('uses defaults and the video id when the title cannot be read', async () => {
      const world = createClipperIngestionWorld();

      await world.service.analyzeYoutube(ingestionUser({ userId: undefined }), {
        youtubeUrl: YOUTUBE_URL,
      });

      expect(world.only()).toMatchObject({
        brandId: null,
        config: {
          language: 'en',
          name: `YouTube · ${VIDEO_ID}`,
          settings: { maxClips: 10, minViralityScore: 50 },
        },
        userId: 'clegacyuser01',
      });
      expect(world.jobs()[0]?.job).toMatchObject({
        language: 'en',
        maxClips: 10,
        userId: 'clegacyuser01',
      });
    });

    it('asks no other host for a link that only mentions YouTube', async () => {
      const world = createClipperIngestionWorld();

      await expect(
        world.service.analyzeYoutube(ingestionUser(), {
          youtubeUrl: `https://attacker.test/youtube.com/watch?v=${VIDEO_ID}`,
        }),
      ).rejects.toThrow('supported public YouTube');

      expect(world.youtube.titleRequests).toEqual([]);
      expect(world.projects()).toEqual([]);
    });

    it('turns a tagged episode into reviewed raw cuts under the current brand', async () => {
      const world = createClipperIngestionWorld();

      await world.service.analyzeYoutube(ingestionUser({ brandId: BRAND }), {
        name: '[podcast] December show',
        youtubeUrl: YOUTUBE_URL,
      });

      expect(world.only()).toMatchObject({
        brandId: BRAND,
        config: {
          settings: { flow: 'review', mode: 'raw-cut', preset: 'podcast' },
        },
      });
    });
  });

  describe('a YouTube video that is not on a connected channel', () => {
    const foreign = () => {
      const world = createClipperIngestionWorld();
      world.youtube.ownerChannel = 'channel-someone-else';
      return world;
    };

    it.each(['createFromYoutube', 'analyzeYoutube'] as const)(
      'starts nothing from %s',
      async (start) => {
        const world = foreign();

        await expect(
          world.service[start](ingestionUser(), { youtubeUrl: YOUTUBE_URL }),
        ).rejects.toThrow("isn't on a YouTube channel you connected");

        expect(world.projects()).toEqual([]);
        expect(world.jobs()).toEqual([]);
      },
    );

    it('refuses a retry that would download it again', async () => {
      const world = foreign();
      world.failedSource();

      await expect(
        world.service.retrySource(ingestionUser(), 'project-1'),
      ).rejects.toThrow("isn't on a YouTube channel you connected");

      expect(world.sourceOf()).toMatchObject({ retryCount: 0 });
      expect(world.jobs()).toEqual([]);
    });

    it('retries when the video is already stored', async () => {
      const world = foreign();
      world.failedSource({ artifact: { mediaUrl: 'https://cdn.test/v' } });

      await expect(
        world.service.retrySource(ingestionUser(), 'project-1'),
      ).resolves.toMatchObject({ status: 'queued' });
    });
  });

  describe('clipping a YouTube video in one step', () => {
    it('stores the chosen identity and queues generation with it', async () => {
      const world = createClipperIngestionWorld();

      const result = await world.service.createFromYoutube(ingestionUser(), {
        avatarId: 'avatar-custom',
        avatarProvider: 'argil',
        language: 'fr',
        maxClips: 12,
        minViralityScore: 72,
        name: 'Custom factory project',
        voiceId: 'voice-custom',
        youtubeUrl: YOUTUBE_URL,
      });

      const id = world.only().id;
      expect(result).toMatchObject({
        batchJobId: `clipper-factory-${id}`,
        estimatedClips: 12,
        identity: { avatarId: 'avatar-custom', source: 'explicit' },
        projectId: id,
        status: 'processing',
      });
      const chosen = {
        avatarId: 'avatar-custom',
        avatarProvider: 'argil',
        language: 'fr',
        maxClips: 12,
        minViralityScore: 72,
        mode: 'avatar',
        voiceId: 'voice-custom',
      };
      expect(world.only()).toMatchObject({
        config: {
          name: 'Custom factory project',
          settings: { ...chosen, flow: 'quick' },
          source: { jobId: `clipper-factory-${id}`, kind: 'youtube' },
        },
        userId: USER,
      });
      expect(world.jobs()).toMatchObject([
        {
          canonicalId: 'clipper.factory',
          job: {
            ...chosen,
            orgId: ORG,
            projectId: id,
            runReferences: [],
            userId: USER,
            youtubeUrl: YOUTUBE_URL,
          },
        },
      ]);
    });

    it("uses the brand's defaults and references", async () => {
      const world = createClipperIngestionWorld();
      world.references.push({
        id: 'mug-1',
        label: 'Ceramic mug',
        referenceCategory: ReferenceImageCategory.PRODUCT,
        url: 'https://cdn.test/mug.png',
      });

      await world.service.createFromYoutube(ingestionUser(), {
        brandId: BRAND,
        youtubeUrl: YOUTUBE_URL,
      });

      expect(world.jobs()[0]?.job).toMatchObject({
        avatarId: 'avatar-brand',
        avatarProvider: 'heygen',
        maxClips: 10,
        minViralityScore: 50,
        runReferences: [
          {
            assetId: 'mug-1',
            description: 'Ceramic mug',
            role: 'product',
            url: 'https://cdn.test/mug.png',
          },
        ],
        voiceId: 'voice-brand',
      });
    });

    it('needs no avatar for raw cuts', async () => {
      const world = createClipperIngestionWorld();

      const result = await world.service.createFromYoutube(ingestionUser(), {
        brandId: BRAND,
        mode: 'raw-cut',
        youtubeUrl: YOUTUBE_URL,
      });

      expect(result.identity).toBeUndefined();
      expect(world.configOf().settings).toMatchObject({ mode: 'raw-cut' });
      expect(world.jobs()[0]?.job).toMatchObject({ mode: 'raw-cut' });
      expect(world.jobs()[0]?.job.avatarId).toBeUndefined();
    });

    it.each([
      [{}, 'provide explicit avatar and voice'],
      [{ avatarProvider: 'genfeedai' }, 'requires a selected reference frame'],
    ] as const)(
      'refuses %o before anything is stored',
      async (dto, message) => {
        const world = createClipperIngestionWorld();

        await expect(
          world.service.createFromYoutube(ingestionUser(), {
            ...dto,
            youtubeUrl: YOUTUBE_URL,
          }),
        ).rejects.toThrow(message);

        expect(world.projects()).toEqual([]);
        expect(world.jobs()).toEqual([]);
      },
    );
  });

  it.each([
    ['createFromYoutube', 'avatar'],
    ['createFromYoutube', 'raw-cut'],
    ['analyzeYoutube', 'avatar'],
  ] as const)(
    "refuses another organization's brand in %s (%s)",
    async (start, mode) => {
      const world = createClipperIngestionWorld();

      await expect(
        world.service[start](ingestionUser(), {
          brandId: FOREIGN_BRAND,
          mode,
          youtubeUrl: YOUTUBE_URL,
        } as never),
      ).rejects.toThrow('Brand');

      expect(world.projects()).toEqual([]);
      expect(world.jobs()).toEqual([]);
    },
  );

  describe.each(['createFromYoutube', 'analyzeYoutube'] as const)(
    'when %s cannot finish',
    (start) => {
      const dto = { brandId: BRAND, youtubeUrl: YOUTUBE_URL };

      it('leaves a failed source that can be retried if the queue refuses', async () => {
        const world = createClipperIngestionWorld();
        world.refuseQueue();

        await expect(
          world.service[start](ingestionUser(), dto),
        ).rejects.toThrow('Queue unavailable');

        expect(world.only().status).toBe('failed');
        expect(world.sourceOf()).toMatchObject({
          failure: { code: 'clip_source_dispatch_failed', retryable: true },
          retryCount: 0,
          status: 'failed',
        });
      });

      it('queues nothing when the project cannot be saved', async () => {
        const world = createClipperIngestionWorld();
        world.hooks.onQuery = (statement) => {
          if (statement === 'clipperProject.create') {
            throw new Error('Project write failed');
          }
        };

        await expect(
          world.service[start](ingestionUser(), dto),
        ).rejects.toThrow('Project write failed');

        expect(world.jobs()).toEqual([]);
      });
    },
  );

  describe('retrying a failed source', () => {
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
      const message = 'YouTube refused to let us download this video.';
      world.failedSource({
        failure: {
          code: 'clip_source_youtube_refused',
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
      world.failedSource(
        {
          artifact: { mediaUrl: 'https://cdn.test/v' },
          flow: 'quick',
          kind: 'upload',
        },
        { flow: 'quick', mode: 'raw-cut' },
      );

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
            sourceKind: 'youtube',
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

    it.each([
      ['analyzeYoutube', 'clipper.analysis'],
      ['createFromYoutube', 'clipper.factory'],
    ] as const)(
      '%s starts the draft itself and keeps its brand',
      async (start, canonicalId) => {
        const world = createClipperIngestionWorld();
        const draftProjectId = await draft(world);

        const result = await world.service[start](ingestionUser(), {
          draftProjectId,
          youtubeUrl: YOUTUBE_URL,
        });

        expect(result.projectId).toBe(draftProjectId);
        expect(world.only()).toMatchObject({
          brandId: BRAND,
          config: { sourceVideoUrl: YOUTUBE_URL },
          status: 'pending',
        });
        expect(world.jobs()).toMatchObject([
          { canonicalId, job: { projectId: draftProjectId } },
        ]);
      },
    );

    it('starts a draft only once', async () => {
      const world = createClipperIngestionWorld();
      const draftProjectId = await draft(world);
      const dto = { draftProjectId, youtubeUrl: YOUTUBE_URL };
      await world.service.analyzeYoutube(ingestionUser(), dto);

      await expect(
        world.service.analyzeYoutube(ingestionUser(), dto),
      ).rejects.toThrow('already started');

      expect(world.jobs()).toHaveLength(1);
    });

    it.each(['analyzeYoutube', 'createFromYoutube'] as const)(
      'returns the draft to draft when %s cannot queue it',
      async (start) => {
        const world = createClipperIngestionWorld();
        const draftProjectId = await draft(world);
        world.refuseQueue();

        await expect(
          world.service[start](ingestionUser(), {
            draftProjectId,
            youtubeUrl: YOUTUBE_URL,
          }),
        ).rejects.toThrow('Queue unavailable');

        expect(world.only().status).toBe('draft');
      },
    );
  });
});
