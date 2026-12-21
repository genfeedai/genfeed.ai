import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { ChannelVideoService } from '@api/services/channel-video/channel-video.service';
import type { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { evaluateMediaReadiness } from '@api/services/media-readiness/media-readiness.evaluator';
import type { MediaReadinessService } from '@api/services/media-readiness/media-readiness.service';
import type { SharedService } from '@api/shared/services/shared/shared.service';
import {
  CredentialPlatform,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import type { MediaProbe } from '@genfeedai/contracts/api-types/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const ORG = 'org-1';
const SOURCE = 'video-1';
const OFF_SPEC = { videoBitrate: 43_700_000 };

type Row = {
  brandId: string | null;
  category: string;
  generationError: string | null;
  generationSource: string | null;
  id: string;
  isDeleted: boolean;
  mediaProbe: unknown;
  metadata: { label: string } | null;
  organizationId: string;
  parentId: string | null;
  s3Key: string | null;
  sourceActionId: string | null;
  status: string;
  storageExpiredAt: null;
};
type Where = Record<string, unknown>;

function videoProbe(overrides: Partial<MediaProbe> = {}): MediaProbe {
  return {
    audioCodec: 'aac',
    container: 'mov,mp4,m4a,3gp,3g2,mj2',
    durationSeconds: 30,
    frameRate: 30,
    height: 1920,
    kind: 'video',
    probedAt: '2026-12-18T10:00:00.000Z',
    sizeBytes: 12 * 1024 * 1024,
    videoBitrate: 8_000_000,
    videoCodec: 'h264',
    width: 1080,
    ...overrides,
  };
}

function row(overrides: Partial<Row> = {}): Row {
  return {
    brandId: 'brand-1',
    category: IngredientCategory.VIDEO,
    generationError: null,
    generationSource: null,
    id: SOURCE,
    isDeleted: false,
    mediaProbe: videoProbe(OFF_SPEC),
    metadata: { label: 'Launch' },
    organizationId: ORG,
    parentId: null,
    s3Key: `ingredients/videos/${SOURCE}`,
    sourceActionId: null,
    status: IngredientStatus.GENERATED,
    storageExpiredAt: null,
    ...overrides,
  };
}

function matches(value: object, where: Where): boolean {
  return Object.entries(where).every(([key, expected]) => {
    const actual = (value as Where)[key];
    if (expected && typeof expected === 'object') {
      const { in: anyOf, notIn } = expected as {
        in?: unknown[];
        notIn?: unknown[];
      };
      return (
        (anyOf?.includes(actual) ?? true) && !(notIn?.includes(actual) ?? false)
      );
    }
    return actual === expected;
  });
}

/** An in-memory organization with an Instagram, a LinkedIn and an X account. */
function makeHarness(
  options: { isAutoConvertEnabled?: boolean; source?: Partial<Row> } = {},
) {
  const rows: Row[] = [row(options.source)];
  const credentials = [
    { id: 'instagram-1', platform: 'INSTAGRAM' },
    { id: 'linkedin-1', platform: 'LINKEDIN' },
    { id: 'twitter-1', platform: 'TWITTER' },
    { id: 'youtube-1', platform: 'YOUTUBE' },
  ].map((credential) => ({
    ...credential,
    brandId: 'brand-1',
    isDeleted: false,
    isVideoAutoConvertEnabled: options.isAutoConvertEnabled ?? false,
    organizationId: ORG,
  }));
  const postMedia = new Map<string, string[]>();
  const makePostClient = () => ({
    update: vi.fn(
      async (args: {
        data: {
          ingredientLinks: {
            createMany: { data: { ingredientId: string }[] };
          };
        };
        where: { id: string };
      }) => {
        postMedia.set(
          args.where.id,
          args.data.ingredientLinks.createMany.data.map(
            ({ ingredientId }) => ingredientId,
          ),
        );
      },
    ),
  });
  const updateMany =
    <T extends object>(table: T[]) =>
    async ({ data, where }: { data: Partial<T>; where: Where }) => {
      const found = table.filter((item) => matches(item, where));
      for (const item of found) Object.assign(item, data);
      return { count: found.length };
    };
  const post = makePostClient();
  // Each transaction holds the advisory lock it asks for until it ends.
  const locks = new Map<string, Promise<unknown>>();
  const $transaction = async (
    run: (tx: {
      $queryRaw: (sql: TemplateStringsArray, key: string) => Promise<void>;
    }) => Promise<unknown>,
  ) => {
    let release: () => void = () => undefined;
    const ended = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      return await run({
        $queryRaw: async (_sql, key) => {
          const holder = locks.get(key);
          locks.set(key, ended);
          await holder;
        },
      });
    } finally {
      release();
    }
  };
  const ingredientUpdateMany = vi.fn(updateMany(rows));
  const prisma = asPrismaService({
    $transaction,
    credential: {
      findFirst: async ({ where }: { where: Where }) =>
        credentials.find((item) => matches(item, where)) ?? null,
      updateMany: updateMany(credentials),
    },
    ingredient: {
      // Newest first, as the service orders its copies.
      findFirst: async ({ where }: { where: Where }) =>
        [...rows].reverse().find((item) => matches(item, where)) ?? null,
      findMany: async ({ where }: { where: Where }) =>
        rows.filter((item) => matches(item, where)),
      updateMany: ingredientUpdateMany,
    },
    post,
  });
  const processVideo = vi.fn().mockResolvedValue({ jobId: 'job-1' });
  const createMediaDocumentsInternal = vi.fn(async (input: Partial<Row>) => {
    const copy = row({
      ...input,
      id: `copy-${rows.length}`,
      mediaProbe: null,
      metadata: null,
      s3Key: null,
    });
    rows.push(copy);
    return { ingredientData: { id: copy.id } };
  });
  const measure = vi.fn(
    async (request: {
      assetIds: string[];
      platforms: CredentialPlatform[];
    }) => {
      const assets = rows
        .filter(({ id }) => request.assetIds.includes(id))
        .map(({ id, mediaProbe }) => ({
          assetId: id,
          kind: 'video' as const,
          probe: mediaProbe as MediaProbe,
        }));
      return {
        probes: new Map(assets.map(({ assetId, probe }) => [assetId, probe])),
        report: evaluateMediaReadiness({
          assets,
          platforms: request.platforms,
        }),
      };
    },
  );
  /** One API process; every process shares the rows above. */
  const makeService = () =>
    new ChannelVideoService(
      prisma,
      { measure } as unknown as MediaReadinessService,
      { createMediaDocumentsInternal } as unknown as SharedService,
      { processVideo } as unknown as FileQueueService,
      createMockLogger(),
    );
  const service = makeService();
  const copies = () => rows.filter(({ parentId }) => parentId === SOURCE);
  const prepare = (
    platform: CredentialPlatform = CredentialPlatform.INSTAGRAM,
    overrides: Partial<Parameters<typeof service.preparePostMedia>[0]> = {},
  ) =>
    service.preparePostMedia({
      actorUserId: 'user-1',
      assetIds: [SOURCE],
      brandId: 'brand-1',
      credentialId:
        platform === CredentialPlatform.INSTAGRAM
          ? 'instagram-1'
          : 'linkedin-1',
      organizationId: ORG,
      platform,
      postId: `post-${platform}`,
      ...overrides,
    });
  return {
    copies,
    ingredientUpdateMany,
    makePostClient,
    makeService,
    measure,
    post,
    postMedia,
    prepare,
    processVideo,
    rows,
    service,
  };
}

const REQUEST = {
  assetId: SOURCE,
  credentialId: 'instagram-1',
  organizationId: ORG,
  userId: 'user-1',
};

describe('ChannelVideoService', () => {
  describe('setting', () => {
    it('is off by default and stores what the person chose', async () => {
      const { service } = makeHarness();

      await expect(service.getSetting(ORG, 'instagram-1')).resolves.toEqual({
        isAutoConvertEnabled: false,
        isAvailable: true,
      });
      await service.updateSetting(ORG, 'instagram-1', true);
      await expect(service.getStatus(REQUEST)).resolves.toMatchObject({
        isAutoConvertEnabled: true,
      });
      await service.updateSetting(ORG, 'instagram-1', false);
      await expect(service.getSetting(ORG, 'instagram-1')).resolves.toEqual({
        isAutoConvertEnabled: false,
        isAvailable: true,
      });
    });

    it('cannot be turned on for a channel without conversion', async () => {
      const { service } = makeHarness();

      await expect(
        service.updateSetting(ORG, 'twitter-1', true),
      ).rejects.toThrow('cannot be converted for this channel yet');
      await expect(service.getSetting(ORG, 'twitter-1')).resolves.toEqual({
        isAutoConvertEnabled: false,
        isAvailable: false,
      });
    });

    it('is out of reach of another organization', async () => {
      const { service } = makeHarness();

      await expect(
        service.updateSetting('org-2', 'instagram-1', true),
      ).rejects.toThrow();
      await expect(
        service.convert({ ...REQUEST, organizationId: 'org-2' }),
      ).rejects.toThrow();
      await expect(service.getSetting(ORG, 'instagram-1')).resolves.toEqual({
        isAutoConvertEnabled: false,
        isAvailable: true,
      });
    });
  });

  describe('a key limited to some brands', () => {
    const allowed = { allowedBrandIds: ['brand-1'] };
    const other = { allowedBrandIds: ['brand-2'] };

    it('reaches only the accounts and videos of its brands', async () => {
      const { copies, rows, service } = makeHarness();

      await expect(
        service.getSetting(ORG, 'instagram-1', other),
      ).rejects.toThrow();
      await expect(
        service.updateSetting(ORG, 'instagram-1', true, other),
      ).rejects.toThrow();
      await expect(
        service.getStatus({ ...REQUEST, ...other }),
      ).rejects.toThrow();
      await expect(service.convert({ ...REQUEST, ...other })).rejects.toThrow();
      await expect(
        service.getSetting(ORG, 'instagram-1', allowed),
      ).resolves.toMatchObject({ isAutoConvertEnabled: false });

      // Its own account, but another brand's video.
      rows[0].brandId = 'brand-2';
      await expect(
        service.convert({ ...REQUEST, ...allowed }),
      ).rejects.toThrow();
      expect(copies()).toEqual([]);

      rows[0].brandId = 'brand-1';
      await service.convert({ ...REQUEST, ...allowed });
      expect(copies()).toHaveLength(1);
    });
  });

  describe('convert', () => {
    it('names the measured value and limit, then makes one copy', async () => {
      const { copies, processVideo, rows, service } = makeHarness();
      const original = structuredClone(rows[0]);

      const before = await service.getStatus(REQUEST);
      expect(before).toMatchObject({ conversion: null, isConvertible: true });
      expect(before.diagnostics[0]).toMatchObject({
        actual: '43.7Mbps',
        limit: 'maximum 25Mbps',
      });

      const [first, second] = await Promise.all([
        service.convert(REQUEST),
        service.convert(REQUEST),
      ]);
      await service.convert(REQUEST);

      expect(copies()).toHaveLength(1);
      expect(first.conversion).toEqual({
        copyId: copies()[0].id,
        state: 'processing',
      });
      expect(second.conversion).toEqual(first.conversion);
      expect(processVideo).toHaveBeenCalledTimes(1);
      expect(processVideo.mock.calls[0][0]).toMatchObject({
        ingredientId: copies()[0].id,
        params: { s3Key: original.s3Key },
        type: 'convert-for-channel',
      });
      expect(rows[0]).toEqual(original);
    });

    it.each([
      ['compliant', {}],
      ['too long', { ...OFF_SPEC, durationSeconds: 1200 }],
    ])('refuses a %s video', async (_name, probe) => {
      const { copies, service } = makeHarness({
        source: { mediaProbe: videoProbe(probe) },
      });

      await expect(service.convert(REQUEST)).rejects.toThrow(
        'cannot be converted',
      );
      expect(copies()).toEqual([]);
    });

    it('makes one copy when two API processes are asked at once', async () => {
      const { copies, makeService, processVideo } = makeHarness();

      const results = await Promise.all([
        makeService().convert(REQUEST),
        makeService().convert(REQUEST),
      ]);

      expect(copies()).toHaveLength(1);
      expect(processVideo).toHaveBeenCalledTimes(1);
      expect(results.map(({ conversion }) => conversion?.copyId)).toEqual([
        copies()[0].id,
        copies()[0].id,
      ]);
    });

    it('converts from a measurement that could not be stored', async () => {
      const { copies, measure, rows, service } = makeHarness();
      const measured = await measure({
        assetIds: [SOURCE],
        platforms: [CredentialPlatform.INSTAGRAM],
      });
      rows[0].mediaProbe = null;
      measure.mockResolvedValue(measured);

      await service.convert(REQUEST);

      expect(copies()).toHaveLength(1);
    });

    it('fails a copy whose file location could not be saved', async () => {
      const { copies, ingredientUpdateMany, processVideo, service } =
        makeHarness();
      ingredientUpdateMany.mockRejectedValueOnce(new Error('database down'));

      const failed = await service.convert(REQUEST);

      expect(failed.conversion).toMatchObject({
        reason: 'The conversion could not be started.',
        state: 'failed',
      });
      expect(copies()[0].status).toBe(IngredientStatus.FAILED);
      expect(processVideo).not.toHaveBeenCalled();
    });

    it('reports a conversion that could not start, and can try again', async () => {
      const { copies, processVideo, service } = makeHarness();
      processVideo.mockRejectedValueOnce(new Error('queue down'));

      const failed = await service.convert(REQUEST);
      expect(failed.conversion).toMatchObject({
        reason: 'The conversion could not be started.',
        state: 'failed',
      });

      const retried = await service.convert(REQUEST);
      expect(retried.conversion?.state).toBe('processing');
      expect(copies()).toHaveLength(2);
    });
  });

  describe('preparePostMedia', () => {
    it('keeps the original while the setting is off', async () => {
      const { copies, postMedia, prepare, service } = makeHarness();

      await expect(service.usesConvertedCopy(REQUEST)).resolves.toBe(false);
      await expect(prepare()).resolves.toBe(false);
      expect(copies()).toEqual([]);
      expect(postMedia.size).toBe(0);
    });

    it('converts for the one channel that needs a copy', async () => {
      const { copies, postMedia, prepare, service } = makeHarness({
        isAutoConvertEnabled: true,
      });

      await expect(service.usesConvertedCopy(REQUEST)).resolves.toBe(true);
      expect(copies()).toEqual([]);
      await expect(prepare(CredentialPlatform.LINKEDIN)).resolves.toBe(false);
      await expect(
        prepare(CredentialPlatform.INSTAGRAM, {
          assetIds: ['image-1', SOURCE],
        }),
      ).resolves.toBe(true);

      expect(copies()).toHaveLength(1);
      expect([...postMedia]).toEqual([
        ['post-instagram', ['image-1', copies()[0].id]],
      ]);
    });

    it('never converts a compliant video', async () => {
      const { copies, prepare, service } = makeHarness({
        isAutoConvertEnabled: true,
        source: { mediaProbe: videoProbe() },
      });

      await expect(service.usesConvertedCopy(REQUEST)).resolves.toBe(false);
      await expect(prepare()).resolves.toBe(false);
      expect(copies()).toEqual([]);
    });

    it('uses a copy someone asked for, even with the setting off', async () => {
      const { copies, postMedia, prepare, service } = makeHarness();
      await service.convert(REQUEST);
      const [copy] = copies();

      await expect(service.usesConvertedCopy(REQUEST)).resolves.toBe(true);
      await prepare();
      expect(postMedia.get('post-instagram')).toEqual([copy.id]);

      // Approving the post again changes nothing.
      await expect(
        prepare(CredentialPlatform.INSTAGRAM, { assetIds: [copy.id] }),
      ).resolves.toBe(false);
      expect(copies()).toHaveLength(1);
    });

    it('replaces a failed copy instead of reusing it', async () => {
      const { copies, postMedia, prepare } = makeHarness({
        isAutoConvertEnabled: true,
      });
      await prepare();
      const [failed] = copies();
      failed.status = IngredientStatus.FAILED;

      await prepare(CredentialPlatform.INSTAGRAM, { assetIds: [failed.id] });

      expect(copies()).toHaveLength(2);
      expect(postMedia.get('post-instagram')).toEqual([copies()[1].id]);
    });

    it('attaches the failed copy, not the original, when the encode cannot start', async () => {
      const { copies, postMedia, prepare, processVideo } = makeHarness({
        isAutoConvertEnabled: true,
      });
      processVideo.mockRejectedValue(new Error('queue down'));

      await prepare();

      expect(copies()[0].status).toBe(IngredientStatus.FAILED);
      expect(postMedia.get('post-instagram')).toEqual([copies()[0].id]);
    });

    it('writes the post inside the approval transaction', async () => {
      const { makePostClient, post, prepare } = makeHarness({
        isAutoConvertEnabled: true,
      });
      const transaction = { post: makePostClient() };

      await prepare(CredentialPlatform.INSTAGRAM, {
        transaction: transaction as never,
      });

      expect(transaction.post.update).toHaveBeenCalledTimes(1);
      expect(post.update).not.toHaveBeenCalled();
    });
  });

  it.each(OUTSIDE_CALLERS)(
    'keeps the YouTube channel settings closed for %s',
    async (_name, caller) => {
      const { service } = makeHarness();
      await runWithActionOrigin(caller, async () => {
        await expect(
          service.getSetting(ORG, 'youtube-1'),
        ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
        await expect(
          service.updateSetting(ORG, 'youtube-1', false),
        ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
        await expect(
          service.getSetting(ORG, 'instagram-1'),
        ).resolves.toBeDefined();
      });
    },
  );

  it.each(IN_APP_CALLERS)(
    'reads the YouTube channel settings for %s',
    async (_name, caller) => {
      const { service } = makeHarness();
      await expect(
        runWithActionOrigin(caller, () => service.getSetting(ORG, 'youtube-1')),
      ).resolves.toBeDefined();
    },
  );
});
