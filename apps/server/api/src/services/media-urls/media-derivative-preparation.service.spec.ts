import { createVariantWorld } from '@api/services/media-urls/media-variant.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { PostVisibility } from '@genfeedai/contracts';
import * as Sentry from '@sentry/nestjs';
import { AxiosError, AxiosHeaders } from 'axios';

vi.unmock('@genfeedai/prisma');
vi.mock('axios', async (original) => original());
vi.mock('@sentry/nestjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/nestjs')>()),
  captureException: vi.fn(),
}));

const NOW = new Date('2026-10-23T12:00:00.000Z');
const SCOPE = { organizationId: 'org-1', userId: 'creator' };

/** The files service refusing a copy. */
const refusal = (status: number, data: unknown) =>
  new AxiosError(
    `Request failed with status code ${status}`,
    undefined,
    undefined,
    undefined,
    {
      config: { headers: new AxiosHeaders() },
      data,
      headers: {},
      status,
      statusText: 'Refused',
    },
  );

function createWorld() {
  const world = createVariantWorld();
  return {
    ...world,
    enqueue: (
      id = 'picture',
      purpose: 'public-social' | 'public-share' = 'public-share',
    ) => world.preparation.enqueue('org-1', id, purpose),
    /** Runs the queued jobs as the worker does. */
    work: async () => {
      for (const { data } of world.queue.jobs.splice(0))
        await world.preparation.process(data);
    },
    queued: () => world.queue.jobs.map(({ data }) => data.ingredientId),
  };
}

describe('MediaDerivativePreparationService', () => {
  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', 'true');
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe('switched on', () => {
    it.each([
      ['for signed delivery', true, false, true],
      ['ahead of signed delivery', false, true, true],
      ['by neither flag', false, false, false],
    ])('%s', async (_case, isDelivered, isPrepared, isEnabled) => {
      const world = createWorld();
      world.addMedia('picture');
      Object.assign(world.flags, {
        isAuthorizedMediaDeliveryEnabled: isDelivered,
        isAuthorizedMediaPreparationEnabled: isPrepared,
      });

      await world.enqueue();
      await world.preparation.enqueuePublicMissing(['picture'], 'public-og');

      expect(world.queued()).toHaveLength(isEnabled ? 2 : 0);
      expect(world.variants()).toHaveLength(isEnabled ? 2 : 0);
    });

    it('never on a self-hosted installation', async () => {
      vi.stubEnv('GENFEED_CLOUD', '');
      const world = createWorld();
      world.addMedia('picture');

      await world.enqueue();

      expect(world.variants()).toEqual([]);
    });

    it('not for a job that was queued before it was switched off', async () => {
      const world = createWorld();
      world.addMedia('picture');
      await world.enqueue();
      world.flags.isAuthorizedMediaDeliveryEnabled = false;

      await world.work();

      expect(world.storage.copies).toEqual([]);
    });
  });

  it('copies public media to an object of its own', async () => {
    const world = createWorld();
    world.addMedia('picture');

    await world.enqueue();
    expect(world.variants()).toMatchObject([
      {
        ingredientId: 'picture',
        organizationId: 'org-1',
        policyVersion: 2,
        purpose: 'public-share',
        sourceKey: 'ingredients/images/picture.png',
        sourceVersion: 1,
        state: 'PENDING',
      },
    ]);
    expect(world.storage.copies).toEqual([]);
    await world.work();

    const [variant] = world.variants();
    const copy = `public/media/org-1/public-share/${variant.sourceIdentity}.png`;
    expect(world.storage.copies).toEqual([
      ['ingredients/images/picture.png', copy],
    ]);
    expect(variant).toMatchObject({
      failureCode: null,
      state: 'READY',
      storageKey: copy,
    });
  });

  it.each([
    ['IMAGE', 'ingredients/images/one.JPG', '.jpg'],
    ['IMAGE_EDIT', 'ingredients/images/one', '.png'],
    ['VIDEO', 'ingredients/videos/one.webm', '.webm'],
    ['VIDEO_EDIT', 'ingredients/videos/one', '.mp4'],
  ])('names the copy of %s %s with %s', async (category, s3Key, ending) => {
    const world = createWorld();
    world.addMedia('picture', { category, s3Key });

    await world.enqueue();
    await world.work();

    const [[from, to]] = world.storage.copies;
    expect(from).toBe(s3Key);
    expect(to.endsWith(ending)).toBe(true);
  });

  it('makes one copy however often it is asked', async () => {
    const world = createWorld();
    world.addMedia('picture');

    await world.enqueue();
    await world.enqueue();
    expect(world.queued()).toEqual(['picture']);
    const [job] = world.queue.jobs;
    await world.work();
    await world.enqueue();
    await world.preparation.process(job.data);

    expect(world.queued()).toEqual([]);
    expect(world.variants()).toHaveLength(1);
    expect(world.storage.copies).toHaveLength(1);
  });

  it.each<[string, Row]>([
    ['of another kind', { category: 'MUSIC' }],
    ['without a file', { s3Key: null }],
    ['stored elsewhere', { s3Key: 'https://elsewhere.example/a.png' }],
  ])('makes no copy of media %s, until that changes', async (_case, values) => {
    const world = createWorld();
    const media = world.addMedia('picture', values);

    await world.enqueue();
    await world.enqueue();
    expect(world.variants()).toMatchObject([{ state: 'UNSUPPORTED' }]);
    expect(world.queued()).toEqual([]);

    Object.assign(media, {
      category: 'IMAGE',
      s3Key: 'ingredients/images/new.png',
      version: 2,
    });
    await world.enqueue();
    await world.work();
    expect(world.variants()).toMatchObject([
      { state: 'UNSUPPORTED' },
      { state: 'READY' },
    ]);
  });

  describe('permission', () => {
    it('comes from the media itself or from a public post', async () => {
      const world = createWorld();
      world.addMedia('shared', { isPublic: false, scope: 'PUBLIC' });
      world.addMedia('posted', { isPublic: false });
      world.addPost('posted');

      await world.enqueue('shared');
      await world.enqueue('posted');

      expect(world.queued()).toEqual(['shared', 'posted']);
    });

    it.each<[string, Row | null]>([
      ['is in no post', null],
      ['is in a private post', { visibility: PostVisibility.PRIVATE }],
      ['is in a deleted post', { isDeleted: true }],
      ['is in a post of another organization', { organizationId: 'org-2' }],
    ])('is missing when private media %s', async (_case, post) => {
      const world = createWorld();
      world.addMedia('picture', { isPublic: false });
      if (post) world.addPost('picture', post);

      await expect(world.enqueue()).rejects.toThrow('no public-delivery');
      await expect(
        world.preparation.prepare(SCOPE, ['picture'], 'public-share'),
      ).rejects.toThrow('no public-delivery');
      expect(world.variants()).toEqual([]);
    });

    it('is never given for a copy to a social platform', async () => {
      const world = createWorld();
      world.addMedia('picture');

      await expect(world.enqueue('picture', 'public-social')).rejects.toThrow(
        'no public-delivery',
      );
      await expect(
        world.preparation.prepare(SCOPE, ['picture'], 'public-social'),
      ).rejects.toThrow('no public-delivery');
      expect(world.variants()).toEqual([]);
    });

    it('is checked again when the job runs', async () => {
      const world = createWorld();
      const media = world.addMedia('picture');
      await world.enqueue();
      const [{ data }] = world.queue.jobs;

      media.isPublic = false;
      await world.preparation.process(data);
      media.isPublic = true;
      await world.preparation.process({ ...data, purpose: 'public-social' });
      await world.preparation.process({ ...data, organizationId: 'org-2' });
      media.version = 2;
      await world.preparation.process(data);
      media.version = 1;
      media.isDeleted = true;
      await world.preparation.process(data);

      expect(world.storage.copies).toEqual([]);
      expect(world.variants()).toMatchObject([{ state: 'PENDING' }]);
    });
  });

  describe('the small copy of a video', () => {
    type World = ReturnType<typeof createWorld>;
    const VIDEO = { category: 'VIDEO', s3Key: 'ingredients/videos/clip.mp4' };

    const copyOf = (world: World, purpose: string) =>
      world.variants().find((variant) => variant.purpose === purpose);

    /** The link a visitor gets to each copy, or none. */
    const links = async (world: World) =>
      Promise.all(
        (['public-share', 'public-tile'] as const).map(async (purpose) => {
          const [projection] = await world.issuer.projectPublicIngredients(
            ['clip'],
            purpose,
          );
          return projection?.grant.url ?? null;
        }),
      );

    it('follows the full copy, from the same untouched original', async () => {
      const world = createWorld();
      world.addMedia('clip', VIDEO);

      await world.enqueue('clip');
      await world.work();
      await world.work();

      const full = copyOf(world, 'public-share');
      const tile = copyOf(world, 'public-tile');
      expect(tile).toMatchObject({
        state: 'READY',
        storageKey: `public/media/org-1/public-tile/${tile?.sourceIdentity}.mp4`,
      });
      expect(world.storage.copies).toEqual([[VIDEO.s3Key, full?.storageKey]]);
      expect(world.storage.tiles).toEqual([[VIDEO.s3Key, tile?.storageKey]]);
    });

    it('is not made for a picture', async () => {
      const world = createWorld();
      world.addMedia('clip');

      await world.enqueue('clip');
      await world.work();
      await world.work();

      expect(world.variants()).toMatchObject([{ purpose: 'public-share' }]);
      expect(world.storage.tiles).toEqual([]);
    });

    it('leaves the full copy in place when the encode fails', async () => {
      const world = createWorld();
      world.addMedia('clip', VIDEO);
      world.storage.onTile = () => {
        throw new Error('encode failed');
      };

      await world.enqueue('clip');
      await world.work();
      await expect(world.work()).rejects.toThrow('encode failed');

      const [full, tile] = await links(world);
      expect(full).toContain('/public-share/');
      expect(tile).toBeNull();
      expect(copyOf(world, 'public-tile')).toMatchObject({ state: 'FAILED' });
    });

    it('leaves the full copy in place when the queue refuses it', async () => {
      const world = createWorld();
      world.addMedia('clip', VIDEO);
      await world.enqueue('clip');
      world.queue.onAdd = () => {
        throw new Error('queue down');
      };

      await world.work();

      expect((await links(world))[0]).toContain('/public-share/');
    });

    it.each<[string, Row, Row]>([
      ['its post is private', { visibility: PostVisibility.PRIVATE }, {}],
      ['its post is deleted', { isDeleted: true }, {}],
      ['the video is deleted', {}, { isDeleted: true }],
      ['the video has a new file', {}, { version: 2 }],
    ])(
      'gets no link, like the full copy, once %s',
      async (_case, postChange, mediaChange) => {
        const world = createWorld();
        const media = world.addMedia('clip', { ...VIDEO, isPublic: false });
        const post = world.addPost('clip');
        await world.enqueue('clip');
        await world.work();
        await world.work();
        expect(await links(world)).toEqual([
          expect.stringContaining('/public-share/'),
          expect.stringContaining('/public-tile/'),
        ]);

        Object.assign(post, postChange);
        Object.assign(media, mediaChange);

        expect(await links(world)).toEqual([null, null]);
      },
    );
  });

  describe('asked for by a member', () => {
    it('prepares everything that was asked for', async () => {
      const world = createWorld();
      world.addMedia('one');
      world.addMedia('two', { scope: 'PUBLIC', userId: 'colleague' });

      await world.preparation.prepare(
        SCOPE,
        ['one', 'two', 'one'],
        'public-share',
      );

      expect(world.queued()).toEqual(['one', 'two']);
    });

    it.each<[string, Row]>([
      ['is not theirs', { userId: 'colleague' }],
      ['is deleted', { isDeleted: true }],
      ['is of another organization', { organizationId: 'org-2' }],
    ])('prepares nothing when one of them %s', async (_case, values) => {
      const world = createWorld();
      world.addMedia('one');
      world.addMedia('two', values);

      await expect(
        world.preparation.prepare(SCOPE, ['one', 'two'], 'public-share'),
      ).rejects.toThrow('Media is unavailable');
      expect(world.queued()).toEqual([]);
    });
  });

  describe('a public page', () => {
    it('queues only what has no copy yet, or whose job was lost', async () => {
      const world = createWorld();
      for (const id of ['ready', 'failed', 'waiting']) {
        world.addMedia(id);
        await world.enqueue(id);
      }
      const [ready, failed] = world.variants();
      ready.state = 'READY';
      failed.state = 'FAILED';
      failed.updatedAt = new Date(0);
      world.queue.jobs.length = 0;
      world.addMedia('new');
      world.addMedia('foreign', { organizationId: 'org-2' });
      world.addMedia('song', { category: 'MUSIC' });
      world.addMedia('private', { isPublic: false });
      world.addMedia('ownerless', { organizationId: null });

      await world.preparation.enqueuePublicMissing(
        [
          'ready',
          'failed',
          'waiting',
          'new',
          'foreign',
          'song',
          'private',
          'ownerless',
        ],
        'public-share',
      );

      expect(world.queued()).toEqual(['waiting', 'new', 'foreign']);
    });

    it('looks for the copy of the current file and purpose', async () => {
      const world = createWorld();
      const media = world.addMedia('picture');
      await world.enqueue();
      await world.work();

      await world.preparation.enqueuePublicMissing(['picture'], 'public-og');
      expect(world.queue.jobs).toMatchObject([
        { data: { purpose: 'public-og' } },
      ]);
      await world.work();

      media.version = 2;
      await world.preparation.enqueuePublicMissing(['picture'], 'public-og');
      expect(world.queued()).toEqual(['picture']);
    });

    it('reads the copies of a whole page at once, up to fifty', async () => {
      const world = createWorld();
      const ids = Array.from({ length: 51 }, (_, index) => `media-${index}`);
      for (const id of ids) world.addMedia(id);

      await world.preparation.enqueuePublicMissing(ids, 'public-share');

      expect(world.queued()).toEqual(ids.slice(0, 50));
      expect(
        world.statements.filter(
          (statement) => statement === 'mediaDeliveryVariant.findMany',
        ),
      ).toHaveLength(1);
    });
  });

  describe('a copy that fails', () => {
    it('is marked, reported and tried again by the queue', async () => {
      const world = createWorld();
      world.addMedia('picture');
      const foreign = world.addVariant('foreign', {
        ingredientId: 'picture',
        organizationId: 'org-2',
      });
      await world.enqueue();
      const [{ data }] = world.queue.jobs;
      const error = refusal(400, { message: 'Not a supported image' });
      world.storage.onCopy = () => {
        throw error;
      };

      await expect(world.preparation.process(data)).rejects.toBe(error);

      expect(foreign.state).toBe('PENDING');
      expect(world.variants()[1]).toMatchObject({
        failureCode: 'PREPARATION_FAILED',
        state: 'FAILED',
        storageKey: null,
      });
      expect(Sentry.captureException).toHaveBeenCalledExactlyOnceWith(error, {
        extra: {
          filesReason: 'Not a supported image',
          filesStatus: 400,
          ingredientId: 'picture',
          organizationId: 'org-1',
          purpose: 'public-share',
        },
        tags: { queue: 'media-delivery' },
      });

      world.storage.onCopy = () => undefined;
      await world.preparation.process(data);
      expect(world.variants()[1]).toMatchObject({
        failureCode: null,
        state: 'READY',
      });
    });

    it.each<[string, Error, Row]>([
      [
        'a long text',
        refusal(503, 'x'.repeat(400)),
        { filesReason: 'x'.repeat(300), filesStatus: 503 },
      ],
      ['no reason', refusal(500, { code: 7 }), { filesStatus: 500 }],
      ['no answer', new AxiosError('Connection reset', 'ECONNRESET'), {}],
      ['another error', new Error('copy failed'), {}],
    ])('is reported with %s', async (_case, error, details) => {
      const world = createWorld();
      world.addMedia('picture');
      await world.enqueue();
      world.storage.onCopy = () => {
        throw error;
      };

      await expect(world.work()).rejects.toBe(error);

      expect(vi.mocked(Sentry.captureException).mock.calls[0][1]).toEqual({
        extra: {
          ...details,
          ingredientId: 'picture',
          organizationId: 'org-1',
          purpose: 'public-share',
        },
        tags: { queue: 'media-delivery' },
      });
    });

    it('is queued again on request, but not within a minute', async () => {
      const world = createWorld();
      world.addMedia('picture');
      await world.enqueue();
      world.queue.jobs.length = 0;
      const [variant] = world.variants();
      variant.state = 'FAILED';

      variant.updatedAt = new Date(NOW.getTime() - 59_999);
      await world.enqueue();
      expect(world.queued()).toEqual([]);

      variant.updatedAt = new Date(NOW.getTime() - 60_000);
      await world.enqueue();
      expect(world.queued()).toEqual(['picture']);
    });
  });
});
