import {
  BRAND,
  createClipperIngestionWorld,
  FOREIGN_BRAND,
  ingestionUser,
  ORG,
  OTHER_ORG,
  USER,
} from '@api/collections/clipper-projects/services/clipper.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';

vi.unmock('@genfeedai/prisma');

describe('ClipperProjectIngestionService uploads', () => {
  describe('preparing an upload', () => {
    it('records the upload and project without the signed upload URL', async () => {
      const world = createClipperIngestionWorld();

      const result = await world.prepare({ sizeBytes: 4_000_000_000 });

      const [asset] = world.tables.table('ingredient');
      const key = `ingredients/videos/${asset?.id}`;
      expect(result).toMatchObject({
        ingredientId: asset?.id,
        projectId: world.only().id,
        uploadUrl: `https://uploads.test/${key}`,
      });
      expect(world.storage.grants).toEqual([
        {
          contentType: 'video/mp4',
          maxBytes: 10 * 1024 * 1024 * 1024,
          s3Key: key,
          sizeBytes: 4_000_000_000,
        },
      ]);
      expect(world.only()).toMatchObject({
        config: {
          source: {
            artifact: { storageKey: key },
            contentType: 'video/mp4',
            flow: 'review',
            ingredientId: asset?.id,
            kind: 'upload',
            status: 'uploading',
          },
          sourceVideoS3Key: key,
        },
        organizationId: ORG,
        status: 'pending',
        userId: USER,
      });
      expect(JSON.stringify(world.only())).not.toContain('uploads.test');
    });

    it('stores the canonical CDN URL when no public URL is issued', async () => {
      const world = createClipperIngestionWorld();
      world.storage.isPublicUrlIssued = false;

      await world.prepare();

      const url = `https://cdn.test/${world.configOf().sourceVideoS3Key}`;
      expect(world.configOf()).toMatchObject({
        source: { artifact: { mediaUrl: url } },
        sourceVideoUrl: url,
      });
    });

    it('keeps a podcast video behind review and refuses podcast audio', async () => {
      const world = createClipperIngestionWorld();
      const podcast = { flow: undefined, name: '[podcast] Episode' };
      const owner = ingestionUser({ brandId: BRAND });

      await expect(
        world.prepare({ ...podcast, contentType: 'audio/mp4' }, owner),
      ).rejects.toThrow('require a video');
      await world.prepare(podcast, owner);

      expect(world.only()).toMatchObject({
        brandId: BRAND,
        config: {
          settings: { flow: 'review', mode: 'raw-cut', preset: 'podcast' },
          source: { flow: 'review' },
        },
      });
    });

    it('accepts audio for analysis without avatar defaults', async () => {
      const world = createClipperIngestionWorld();

      await world.prepare({ contentType: 'audio/mpeg', mode: 'raw-cut' });

      expect(world.sourceOf()).toMatchObject({ contentType: 'audio/mpeg' });
      expect(world.jobs()).toEqual([]);
    });

    it.each([
      [
        { contentType: 'audio/mpeg', flow: 'quick', mode: 'raw-cut' },
        'Audio sources require avatar mode',
      ],
      [{ brandId: FOREIGN_BRAND }, 'Brand'],
    ])(
      'refuses %o before any upload record exists',
      async (values, message) => {
        const world = createClipperIngestionWorld();

        await expect(world.prepare(values)).rejects.toThrow(message);

        expect(world.tables.table('ingredient')).toEqual([]);
        expect(world.storage.grants).toEqual([]);
        expect(world.projects()).toEqual([]);
      },
    );
  });

  describe('finalizing an upload', () => {
    it('confirms the stored file and queues analysis once', async () => {
      const world = createClipperIngestionWorld();
      const finalize = await world.upload({ maxClips: 6, sizeBytes: 100 });

      const first = await finalize();
      const id = world.only().id;
      expect(first).toMatchObject({
        batchJobId: `clipper-analysis-${id}`,
        estimatedClips: 6,
        status: 'analyzing',
      });
      await expect(finalize()).resolves.toMatchObject({
        batchJobId: first.batchJobId,
        estimatedClips: 6,
      });

      // The probed size and length, not what the client declared.
      expect(world.sourceOf()).toMatchObject({
        durationSeconds: 600,
        jobId: `clipper-analysis-${id}`,
        sizeBytes: 4_000_000,
        status: 'queued',
      });
      expect(world.tables.table('ingredient')).toMatchObject([
        { status: 'UPLOADED' },
      ]);
      expect(world.jobs()).toMatchObject([
        {
          canonicalId: 'clipper.analysis',
          job: {
            projectId: id,
            source: { status: 'queued' },
            youtubeUrl: world.configOf().sourceVideoUrl,
          },
        },
      ]);
    });

    it('queues generation for a one-step raw cut', async () => {
      const world = createClipperIngestionWorld();
      const finalize = await world.upload({ flow: 'quick', mode: 'raw-cut' });

      await expect(finalize()).resolves.toMatchObject({ status: 'processing' });

      expect(world.jobs()).toMatchObject([
        { canonicalId: 'clipper.factory', job: { mode: 'raw-cut' } },
      ]);
    });

    it('passes the selected reference frame to a managed avatar run', async () => {
      const world = createClipperIngestionWorld();
      const finalize = await world.upload({
        avatarProvider: 'genfeedai',
        flow: 'quick',
      });
      world.only().config = {
        ...world.configOf(),
        referenceFrames: {
          candidates: [
            {
              diagnostics: [],
              id: 'frame-1',
              mimeType: 'image/jpeg',
              status: 'available',
              storageKey: 'organizations/org-1/clips/frame-1.jpg',
              timestampSeconds: 12,
              url: 'https://cdn.test/reference.jpg',
            },
          ],
          diagnostics: [],
          schemaVersion: 1,
          selectedCandidateId: 'frame-1',
          status: 'selected',
        },
      };

      await finalize();

      expect(world.jobs()[0]?.job).toMatchObject({
        avatarProvider: 'genfeedai',
        referenceImageUrl: 'https://cdn.test/reference.jpg',
      });
    });

    it.each([
      [{ size: 11 * 1024 * 1024 * 1024 }, 'Clip sources may be up to 10 GB.'],
      [{ size: undefined }, 'uploaded clip source size is unavailable'],
      [{ duration: undefined }, 'uploaded clip source duration is unavailable'],
    ])(
      'removes a pending project whose file has %o',
      async (probed, message) => {
        const world = createClipperIngestionWorld();
        const finalize = await world.upload();
        const [asset] = world.tables.table('ingredient');
        Object.assign(asset as Row, { status: 'UPLOADED' });
        Object.assign(
          world.stored('metadata', String(asset?.metadataId)),
          { duration: 3600, size: 100 },
          probed,
        );

        await expect(finalize()).rejects.toThrow(message);

        expect(world.only().isDeleted).toBe(true);
        expect(world.jobs()).toEqual([]);
      },
    );

    it('removes a pending project whose file is not audio or video', async () => {
      const world = createClipperIngestionWorld();
      const finalize = await world.upload();
      Object.assign(world.tables.table('ingredient')[0] as Row, {
        mimeType: null,
      });

      await expect(finalize()).rejects.toThrow('not supported audio or video');

      expect(world.only().isDeleted).toBe(true);
    });

    it.each([
      [422, { duration: 600, size: 100 }],
      [413, { height: 1, size: 11 * 1024 * 1024 * 1024, width: 1 }],
    ])(
      'removes the pending project when the file is refused with %i',
      async (status, probed) => {
        const world = createClipperIngestionWorld();
        const finalize = await world.upload();
        world.storage.probe = () => probed;

        await expect(finalize()).rejects.toMatchObject({ status });

        expect(world.only().isDeleted).toBe(true);
        expect(world.storage.deleted).toHaveLength(1);
      },
    );

    it('keeps the project when the stored file is not found', async () => {
      const world = createClipperIngestionWorld();
      const finalize = await world.upload();
      world.storage.probe = () => {
        throw Object.assign(new Error('missing'), {
          response: { status: 404 },
        });
      };

      await expect(finalize()).rejects.toMatchObject({ status: 404 });

      // Another finalize may own the project.
      expect(world.only().isDeleted).toBe(false);
    });

    it('reports the refusal even when removing the project fails', async () => {
      const world = createClipperIngestionWorld();
      const finalize = await world.upload();
      world.storage.probe = () => ({});
      world.hooks.onQuery = (statement) => {
        if (statement.startsWith('clipperProject.update')) {
          throw new Error('db down');
        }
      };

      await expect(finalize()).rejects.toMatchObject({ status: 422 });
    });

    it('does not queue a file that is not ready', async () => {
      const world = createClipperIngestionWorld();
      const finalize = await world.upload();
      const [asset] = world.tables.table('ingredient');
      Object.assign(asset as Row, { status: 'FAILED' });

      await expect(finalize()).rejects.toThrow('is not ready');

      expect(world.jobs()).toEqual([]);
    });

    it.each([
      ['another organization', { organizationId: OTHER_ORG }],
      ['another member, for the file', { userId: 'cuseranother' }],
    ])('refuses %s', async (_label, actor) => {
      const world = createClipperIngestionWorld();
      const prepared = await world.prepare();

      await expect(
        world.finalize(prepared.ingredientId, ingestionUser(actor)),
      ).rejects.toThrow('not found');

      expect(world.jobs()).toEqual([]);
    });

    it('refuses an upload another tab has since replaced', async () => {
      const world = createClipperIngestionWorld();
      await world.prepare();
      world.sourceOf().ingredientId = 'ingredient-newer';

      await expect(world.finalize('ingredient-1')).rejects.toThrow(
        'replaced by a newer one',
      );

      expect(world.jobs()).toEqual([]);
    });

    it('refuses a project without an upload', async () => {
      const world = createClipperIngestionWorld();
      world.failedSource();

      await expect(world.finalize('ingredient-1')).rejects.toThrow(
        'does not have a pending uploaded source',
      );
    });
  });

  describe('uploads for a draft', () => {
    const draft = async (
      world: ReturnType<typeof createClipperIngestionWorld>,
    ) => {
      const { id } = await world.service.createDraft(ingestionUser(), {
        brandId: BRAND,
      });
      return String(id);
    };

    it('stays a draft so a failed transfer can be prepared again', async () => {
      const world = createClipperIngestionWorld();
      const draftProjectId = await draft(world);

      await world.prepare({ draftProjectId, filename: 'first.mp4' });
      const second = await world.prepare({ draftProjectId });

      expect(second.projectId).toBe(draftProjectId);
      expect(world.only()).toMatchObject({
        brandId: BRAND,
        status: 'draft',
      });
      expect(world.sourceOf()).toMatchObject({
        filename: 'podcast.mp4',
        ingredientId: second.ingredientId,
      });
    });

    it('refuses an upload for a started draft before creating a record', async () => {
      const world = createClipperIngestionWorld();
      const draftProjectId = await draft(world);
      world.only().status = 'analyzing';

      await expect(world.prepare({ draftProjectId })).rejects.toThrow(
        'already started',
      );

      expect(world.tables.table('ingredient')).toEqual([]);
    });

    const uploadedDraft = async (values: Row = {}) => {
      const world = createClipperIngestionWorld();
      const draftProjectId = await draft(world);
      const finalize = await world.upload({ draftProjectId, ...values });
      /** Changes the draft just before the start claims it. */
      const beforeClaim = (change: () => void) => {
        let isChanged = false;
        world.hooks.onQuery = (statement) => {
          if (statement !== 'clipperProject.updateMany' || isChanged) return;
          isChanged = true;
          change();
          world.only().updatedAt = new Date('2030-01-01T00:00:00.000Z');
        };
      };
      return { beforeClaim, finalize, world };
    };

    it('claims an upload draft when its upload is finalized', async () => {
      const { finalize, world } = await uploadedDraft();

      await expect(finalize()).resolves.toMatchObject({ status: 'analyzing' });

      expect(world.only().status).toBe('pending');
      expect(world.jobs()).toHaveLength(1);
    });

    it('still starts when only an autosave touched the draft', async () => {
      const { beforeClaim, finalize, world } = await uploadedDraft();
      beforeClaim(() => undefined);

      await expect(finalize()).resolves.toMatchObject({ status: 'analyzing' });

      expect(world.jobs()).toHaveLength(1);
    });

    it.each([
      [
        'its source',
        (config: Row) => ({ ...config, sourceVideoS3Key: 'videos/other' }),
      ],
      [
        'its settings',
        (config: Row) => ({
          ...config,
          settings: { ...(config.settings as Row), maxClips: 30 },
        }),
      ],
    ])('does not start when %s changed meanwhile', async (_label, change) => {
      const { beforeClaim, finalize, world } = await uploadedDraft();
      beforeClaim(() => {
        world.only().config = change(world.configOf());
      });

      await expect(finalize()).rejects.toThrow('source or settings changed');

      expect(world.only().status).toBe('draft');
      expect(world.jobs()).toEqual([]);
    });

    it('does not queue a draft another start claimed', async () => {
      const { beforeClaim, finalize, world } = await uploadedDraft();
      beforeClaim(() => {
        world.only().status = 'pending';
      });

      await expect(finalize()).rejects.toThrow('already started');

      expect(world.jobs()).toEqual([]);
    });

    it.each(['review', 'quick'])(
      'returns a %s upload to draft when it cannot be queued',
      async (flow) => {
        const { finalize, world } = await uploadedDraft({
          flow,
          mode: 'raw-cut',
        });
        world.refuseQueue();

        await expect(finalize()).rejects.toThrow('Queue unavailable');

        expect(world.only().status).toBe('draft');
        expect(world.sourceOf()).toMatchObject({ status: 'uploading' });
      },
    );
  });
});
