import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import {
  AgentSourceDownloadService,
  AgentSourceImportPendingError,
} from '@api/services/agent-source-ingest/agent-source-download.service';
import type {
  AgentSourceIngestContext,
  AgentSourceIngestInput,
  SourceUrlImportScope,
} from '@api/services/agent-source-ingest/agent-source-ingest.interface';
import { AgentSourceIngestService } from '@api/services/agent-source-ingest/agent-source-ingest.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { HttpService } from '@nestjs/axios';
import { of, throwError } from 'rxjs';

vi.unmock('@genfeedai/prisma');

const network = vi.hoisted(() => ({
  resolveSafeDestination: vi.fn(),
  safeFetch: vi.fn(),
}));
vi.mock('@libs/security/destination-guard', () => network);

const CONTEXT: AgentSourceIngestContext = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  threadId: 'thread-1',
  userId: 'user-1',
};
const URL_VIDEO = 'https://media.example/video.mp4';
const URL_YOUTUBE = 'https://www.youtube.com/watch?v=abcdefghijk';
const CONTENT_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
};
const METADATA = {
  duration: 45.5,
  hasAudio: true,
  height: 1079.7,
  size: 10_000.4,
  width: 1920.2,
};
const MINUTE = 60 * 1000;
const FAILED_MESSAGE =
  'Source import failed. Retry this source from the same thread.';

/** The real import and download on fake tables, web, storage and job queue. */
function createWorld() {
  const tables = createInMemoryTables({
    relations: {
      ingredient: {
        brand: { from: 'brandId', table: 'brand', to: 'id' },
        metadata: { from: 'metadataId', table: 'metadata', to: 'id' },
        organization: {
          from: 'organizationId',
          table: 'organization',
          to: 'id',
        },
        user: { from: 'userId', table: 'user', to: 'id' },
      },
    },
    unique: { ingredient: ['id'] },
  });
  for (const number of [1, 2]) {
    tables.insert('organization', { id: `org-${number}` });
    tables.insert('brand', { id: `brand-${number}` });
    tables.insert('user', { id: `user-${number}` });
  }
  const { threadId, ...owner } = CONTEXT;
  const thread = tables.insert('agentThread', { id: threadId, ...owner });

  /** What happens elsewhere just before a query, once. */
  const beforeQuery = new Map<string, () => void>();
  const prisma = createInMemoryPrisma(tables, {
    onQuery: (statement, args) => {
      const { generationStage } = (args.data ?? {}) as Row;
      const name = generationStage ? `${statement}:job` : statement;
      const happen = beforeQuery.get(name);
      beforeQuery.delete(name);
      happen?.();
    },
  });

  const web = {
    /** What happens elsewhere while the media downloads. */
    during: (): void => undefined,
    fetched: [] as string[],
  };
  network.resolveSafeDestination.mockImplementation(async (raw: string) => {
    const url = new URL(raw);
    if (url.hostname === 'localhost') throw new Error('Blocked destination');
    return { url };
  });
  network.safeFetch.mockImplementation(async (url: string) => {
    web.fetched.push(url);
    web.during();
    return new Response('media bytes', {
      headers: {
        'content-type': CONTENT_TYPES[url.split('.').at(-1) ?? ''] ?? '',
      },
    });
  });

  const storage = new Map<string, string>();
  const files = {
    extractMetadataFromUrl: async () => METADATA,
    uploadStreamToS3: async (
      key: string,
      type: string,
      { data }: { data: AsyncIterable<Uint8Array> },
    ) => {
      const chunks: Uint8Array[] = [];
      for await (const chunk of data) chunks.push(chunk);
      const s3Key = `ingredients/${type}/${key}`;
      storage.set(s3Key, Buffer.concat(chunks).toString());
      return { ...METADATA, publicUrl: `https://cdn.example/${s3Key}`, s3Key };
    },
  };
  const queue = {
    added: [] as Row[],
    /** Whether a job can be looked up at the moment. */
    isReachable: true,
  };
  const http = {
    get: (address: string) => {
      const jobId = address.split('/').at(-1);
      const job = queue.added.find(({ id }) => id === jobId);
      if (!queue.isReachable || !job)
        return throwError(() => ({
          response: { status: queue.isReachable ? 404 : 400 },
        }));
      const sourceS3Key = `ingredients/videos/${job.ingredientId}`;
      return of({
        data: {
          jobId,
          result: { sourceS3Key, sourceUrl: `https://cdn.example/${jobId}` },
          state: 'completed',
        },
      });
    },
    post: (_address: string, job: Row) => {
      queue.added.push(job);
      return of({ data: { jobId: job.id } });
    },
  };
  const service = new AgentSourceIngestService(
    asPrismaService(prisma as object),
    new AgentSourceDownloadService(
      files as unknown as FilesClientService,
      http as unknown as HttpService,
      asConfigService({
        get: (key: string) =>
          key === 'GENFEEDAI_API_KEY' ? 'service-key' : 'http://files',
      }),
      createMockLogger(),
    ),
  );

  const ingredients = () => tables.table('ingredient');
  return {
    beforeQuery,
    ingest: (input: AgentSourceIngestInput, context: Row = {}) =>
      service.ingest(input, { ...CONTEXT, ...context }),
    /** Imports to the fixed id `cshared`, as saving a post does. */
    importShared: (scope: Partial<SourceUrlImportScope> = {}) =>
      service.importUrl(
        {
          ingredientId: 'cshared',
          kind: 'video',
          label: 'Saved post',
          retryHint: 'Save the post again.',
          sourceActionId: 'source-post:shared',
          url: URL_VIDEO,
        },
        { ...owner, ...scope },
      ),
    ingredients,
    /** The only ingredient there is. */
    only: (): Row => {
      expect(ingredients()).toHaveLength(1);
      return ingredients()[0];
    },
    queue,
    storage,
    store: (row: Row) =>
      tables.insert('ingredient', {
        category: 'VIDEO',
        id: 'cshared',
        s3Key: 'ingredients/videos/old',
        status: 'UPLOADED',
        ...owner,
        ...row,
      }),
    tables,
    thread,
    web,
  };
}

describe('AgentSourceIngestService', () => {
  describe('importing a URL', () => {
    it('adds one finished source to the Library with its media details', async () => {
      const world = createWorld();
      let duringDownload: Row = {};
      world.web.during = () => {
        duringDownload = structuredClone(world.only());
      };

      const { ingredientId } = await world.ingest({
        title: '  Source interview ',
        url: ` ${URL_VIDEO}#t=10 `,
      });

      const digest = String(world.only().sourceActionId).split(':')[1];
      expect(digest).toMatch(/^[a-f0-9]{64}$/);
      expect(ingredientId).toBe(`c${digest.slice(0, 48)}`);
      expect(duringDownload).toMatchObject({
        category: 'VIDEO',
        status: 'PROCESSING',
      });
      expect(world.web.fetched).toEqual([URL_VIDEO]);
      const s3Key = `ingredients/videos/${ingredientId}`;
      expect([...world.storage]).toEqual([[s3Key, 'media bytes']]);
      expect(world.only()).toMatchObject({
        brandId: 'brand-1',
        category: 'VIDEO',
        fileSize: 10_000,
        generationError: null,
        id: ingredientId,
        isDeleted: false,
        organizationId: 'org-1',
        origin: 'IMPORTED',
        s3Key,
        sourceActionId: `agent-source:${digest}`,
        status: 'UPLOADED',
        userId: 'user-1',
      });
      expect(world.tables.table('metadata')).toMatchObject([
        {
          duration: 45.5,
          extension: 'MP4',
          hasAudio: true,
          height: 1080,
          id: world.only().metadataId,
          isDeleted: false,
          label: 'Source interview',
          size: 10_000,
          width: 1920,
        },
      ]);
    });

    it.each([
      ['photo.jpg', undefined, 'VIDEO', 'IMAGE', 'JPEG'],
      ['photo.jpg', 'image', 'IMAGE', 'IMAGE', 'JPEG'],
      ['song.mp3', 'audio', 'AUDIO', 'AUDIO', 'MP3'],
      ['video.mp4', 'video', 'VIDEO', 'VIDEO', 'MP4'],
    ] as const)(
      'files %s asked for as %s under %s, then %s with extension %s',
      async (file, kind, before, after, extension) => {
        const world = createWorld();
        let first: unknown;
        world.web.during = () => {
          first = world.only().category;
        };
        await world.ingest({ kind, url: `https://media.example/${file}` });
        expect([first, world.only().category]).toEqual([before, after]);
        expect(world.tables.table('metadata')).toMatchObject([{ extension }]);
      },
    );

    it('refuses media of another kind than asked for', async () => {
      const world = createWorld();
      await expect(
        world.ingest({ kind: 'image', url: URL_VIDEO }),
      ).rejects.toThrow('matching the selected kind');
      expect(world.only()).toMatchObject({ status: 'FAILED' });
      expect(world.storage.size).toBe(0);
    });

    it.each([
      ['no title', undefined, 'Imported source'],
      ['a blank title', '  ', 'Imported source'],
      ['a long title', 'a'.repeat(201), 'a'.repeat(200)],
    ])('names a source with %s', async (_name, title, label) => {
      const world = createWorld();
      await world.ingest({ title, url: URL_VIDEO });
      expect(world.tables.table('metadata')).toMatchObject([{ label }]);
    });

    it('works in a thread without a brand', async () => {
      const world = createWorld();
      world.thread.brandId = null;
      await world.ingest({ url: URL_VIDEO }, { brandId: undefined });
      await world.ingest({ url: URL_VIDEO }, { brandId: undefined });
      expect(world.only()).toMatchObject({ status: 'UPLOADED' });
      expect(world.only().brandId ?? null).toBeNull();
      expect(world.web.fetched).toHaveLength(1);
    });

    it('gives back the finished copy when asked again', async () => {
      const world = createWorld();
      const first = await world.ingest({ url: URL_VIDEO });
      const before = structuredClone(world.only());
      expect(await world.ingest({ title: 'New', url: URL_VIDEO })).toEqual(
        first,
      );
      expect(world.only()).toEqual(before);
      expect(world.web.fetched).toHaveLength(1);
    });

    it('keeps a copy per organization, brand, member, thread, address and kind', async () => {
      const world = createWorld();
      const other = {
        brandId: 'brand-2',
        organizationId: 'org-2',
        threadId: 'thread-2',
        userId: 'user-2',
      };
      const requests: Array<[AgentSourceIngestInput, Row]> = [
        [{ url: URL_VIDEO }, {}],
        [{ kind: 'video', url: URL_VIDEO }, {}],
        [{ url: 'https://media.example/other.mp4' }, {}],
        ...Object.entries(other).map(
          ([field, value]): [AgentSourceIngestInput, Row] => [
            { url: URL_VIDEO },
            { [field]: value },
          ],
        ),
      ];
      const ids = new Set<string>();
      for (const [input, change] of requests) {
        const { threadId: id, ...owner } = { ...CONTEXT, ...change };
        Object.assign(world.thread, { id, ...owner });
        ids.add((await world.ingest(input, change)).ingredientId);
      }
      expect(ids.size).toBe(requests.length);
      expect(world.ingredients()).toHaveLength(requests.length);
    });

    it('refuses an unsafe address before adding anything', async () => {
      const world = createWorld();
      await expect(
        world.ingest({ url: 'http://localhost/video.mp4' }),
      ).rejects.toThrow('Blocked destination');
      expect(world.ingredients()).toEqual([]);
      expect(world.web.fetched).toEqual([]);
    });

    it.each([{}, { url: ' ' }, { ingredientId: 'cshared', url: URL_VIDEO }])(
      'requires exactly one source: %j',
      async (input) => {
        const world = createWorld();
        world.store({});
        await expect(world.ingest(input)).rejects.toThrow('exactly one');
        expect(world.web.fetched).toEqual([]);
      },
    );
  });

  describe('the thread', () => {
    const GONE = 'The active thread scope is no longer available.';

    it.each([
      { brandId: 'brand-2' },
      { id: 'thread-2' },
      { isDeleted: true },
      { organizationId: 'org-2' },
      { userId: 'user-2' },
    ])('imports and reuses nothing from a thread with %j', async (change) => {
      const world = createWorld();
      world.store({});
      Object.assign(world.thread, change);
      await expect(world.ingest({ url: URL_VIDEO })).rejects.toThrow(GONE);
      await expect(world.ingest({ ingredientId: 'cshared' })).rejects.toThrow(
        GONE,
      );
      expect(world.ingredients()).toHaveLength(1);
      expect(world.web.fetched).toEqual([]);
    });

    it('does not finish an import whose thread was deleted meanwhile', async () => {
      const world = createWorld();
      world.web.during = () => {
        world.thread.isDeleted = true;
      };
      await expect(world.ingest({ url: URL_VIDEO })).rejects.toThrow(GONE);
      expect(world.only()).toMatchObject({
        generationError: FAILED_MESSAGE,
        status: 'FAILED',
      });
    });
  });

  describe('an import that did not finish', () => {
    it('says why it failed, and starts over in the same place', async () => {
      const world = createWorld();
      world.web.during = () => {
        throw new Error('Download unavailable');
      };
      await expect(world.ingest({ url: URL_VIDEO })).rejects.toThrow(
        'Download unavailable',
      );
      expect(world.only()).toMatchObject({
        generationError: FAILED_MESSAGE,
        status: 'FAILED',
      });
      const { id } = world.only();
      world.only().generationStage = 'source-job:old';

      let duringRetry: Row = {};
      world.web.during = () => {
        duringRetry = structuredClone(world.only());
      };
      await expect(world.ingest({ url: URL_VIDEO })).resolves.toEqual({
        ingredientId: id,
      });
      expect(duringRetry).toMatchObject({
        generationError: null,
        generationStage: null,
        status: 'PROCESSING',
      });
      expect(world.only()).toMatchObject({ status: 'UPLOADED' });
    });

    it('is left alone while it is still running', async () => {
      const world = createWorld();
      world.store({ status: 'PROCESSING' });
      const before = structuredClone(world.only());
      await expect(world.importShared()).rejects.toThrow('already in progress');
      expect(world.only()).toEqual(before);
      expect(world.web.fetched).toEqual([]);
    });

    it.each([
      { brandId: 'brand-2' },
      { isDeleted: true },
      { organizationId: 'org-2' },
      { status: 'PROCESSING' },
    ])('is not started over once it has %j', async (change) => {
      const world = createWorld();
      world.store({ status: 'FAILED' });
      world.beforeQuery.set('ingredient.updateMany', () => {
        Object.assign(world.only(), change);
      });
      await expect(world.importShared()).rejects.toThrow('already in progress');
      expect(world.only()).toMatchObject({ status: 'FAILED', ...change });
      expect(world.web.fetched).toEqual([]);
    });

    it('is left alone when another request added it first', async () => {
      const world = createWorld();
      world.beforeQuery.set('ingredient.create', () =>
        world.store({ status: 'PROCESSING' }),
      );
      await expect(world.importShared()).rejects.toThrow('already exists');
      expect(world.only()).toMatchObject({ status: 'PROCESSING' });
      expect(world.tables.table('metadata')).toEqual([]);
      expect(world.web.fetched).toEqual([]);
    });

    it('stays cancelled when the download finishes later (#9735)', async () => {
      const world = createWorld();
      world.web.during = () => {
        Object.assign(world.only(), {
          generationError: 'Cancelled',
          status: 'FAILED',
        });
      };
      await expect(world.ingest({ url: URL_VIDEO })).rejects.toThrow(
        'This source import was stopped before it finished.',
      );
      expect(world.only()).toMatchObject({
        generationError: 'Cancelled',
        status: 'FAILED',
      });
    });

    it('stays deleted when the download finishes later', async () => {
      const world = createWorld();
      world.web.during = () => {
        world.only().isDeleted = true;
      };
      await expect(world.ingest({ url: URL_VIDEO })).rejects.toThrow(
        'This source import was stopped before it finished.',
      );
      expect(world.only()).toMatchObject({
        isDeleted: true,
        status: 'PROCESSING',
      });
    });

    it('still lands after it timed out (#9735)', async () => {
      const world = createWorld();
      world.web.during = () => {
        Object.assign(world.only(), {
          generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
          status: 'FAILED',
        });
      };
      await world.ingest({ url: URL_VIDEO });
      expect(world.only()).toMatchObject({
        generationError: null,
        status: 'UPLOADED',
      });
    });

    it.each(['ingredient.create', 'ingredient.update'])(
      'passes on a database failure at %s',
      async (statement) => {
        const world = createWorld();
        world.beforeQuery.set(statement, () => {
          throw new Error('Database unavailable');
        });
        await expect(world.ingest({ url: URL_VIDEO })).rejects.toThrow(
          'Database unavailable',
        );
        expect(world.ingredients().map(({ status }) => status)).toEqual(
          statement === 'ingredient.update' ? ['FAILED'] : [],
        );
      },
    );
  });

  describe('a video that a job extracts', () => {
    it('is asked for once, and picked up again after an interruption', async () => {
      const world = createWorld();
      world.queue.isReachable = false;
      await expect(world.ingest({ url: URL_YOUTUBE })).rejects.toBeInstanceOf(
        AgentSourceImportPendingError,
      );
      const { id } = world.only();
      expect(world.only()).toMatchObject({
        generationStage: `source-job:agent-source-${id}`,
        status: 'PROCESSING',
      });
      expect(world.queue.added).toMatchObject([
        { ingredientId: id, organizationId: 'org-1', userId: 'user-1' },
      ]);

      world.queue.isReachable = true;
      await expect(world.ingest({ url: URL_YOUTUBE })).resolves.toEqual({
        ingredientId: id,
      });
      expect(world.queue.added).toHaveLength(1);
      expect(world.only()).toMatchObject({
        s3Key: `ingredients/videos/${id}`,
        status: 'UPLOADED',
      });
    });

    it.each([
      { brandId: 'brand-2' },
      { isDeleted: true },
      { organizationId: 'org-2' },
      { status: 'FAILED' },
    ])('is not asked for once its ingredient has %j', async (change) => {
      const world = createWorld();
      world.beforeQuery.set('ingredient.updateMany:job', () => {
        Object.assign(world.only(), change);
      });
      await expect(world.ingest({ url: URL_YOUTUBE })).rejects.toThrow(
        'Source import scope changed before extraction.',
      );
      expect(world.queue.added).toEqual([]);
      expect(world.only()).toMatchObject({ status: 'PROCESSING', ...change });
      expect(world.only()).not.toHaveProperty('generationError');
    });

    it('fails when its job cannot be recorded', async () => {
      const world = createWorld();
      world.beforeQuery.set('ingredient.updateMany:job', () => {
        throw new Error('Database unavailable');
      });
      await expect(world.ingest({ url: URL_YOUTUBE })).rejects.toThrow(
        'Database unavailable',
      );
      expect(world.queue.added).toEqual([]);
      expect(world.only()).toMatchObject({ status: 'FAILED' });
    });
  });

  describe('a source that was deleted from the Library', () => {
    it.each(['UPLOADED', 'FAILED', 'PROCESSING'])(
      'is imported again when it was %s',
      async (status) => {
        const world = createWorld();
        await world.importShared();
        Object.assign(world.only(), {
          generationError: 'Old error',
          generationStage: 'source-job:old',
          isDeleted: true,
          status,
          storagePurgedAt: new Date(Date.now() - 11 * MINUTE),
          thumbnailKey: 'ingredients/thumbnails/cshared',
        });
        world.storage.clear();
        let duringDownload: Row = {};
        world.web.during = () => {
          duringDownload = structuredClone(world.only());
        };

        await expect(world.importShared()).resolves.toEqual({
          ingredientId: 'cshared',
        });
        expect(duringDownload).toMatchObject({
          generationError: null,
          generationStage: null,
          status: 'PROCESSING',
        });
        expect(world.only()).toMatchObject({
          isDeleted: false,
          status: 'UPLOADED',
          storagePurgedAt: null,
          thumbnailKey: null,
        });
        expect([...world.storage.keys()]).toEqual([world.only().s3Key]);
        expect(world.tables.table('metadata')).toHaveLength(1);
      },
    );

    it('is imported again when the trash purge never reached it', async () => {
      const world = createWorld();
      await world.importShared();
      Object.assign(world.only(), { isDeleted: true, storagePurgedAt: null });
      await world.importShared();
      expect(world.only()).toMatchObject({
        isDeleted: false,
        status: 'UPLOADED',
      });
    });

    it('waits while the trash purge may still delete its files', async () => {
      const world = createWorld();
      world.store({
        isDeleted: true,
        storagePurgedAt: new Date(Date.now() - 9 * MINUTE),
      });
      const before = structuredClone(world.only());
      await expect(world.importShared()).rejects.toThrow(
        'old files are still being deleted',
      );
      expect(world.only()).toEqual(before);
      expect(world.web.fetched).toEqual([]);
    });
  });

  describe('the same id in another organization or brand', () => {
    const SCOPES = [{ organizationId: 'org-2' }, { brandId: 'brand-2' }];
    const STATES = [
      { status: 'UPLOADED' },
      { status: 'FAILED' },
      { status: 'PROCESSING' },
      { generationStage: 'source-job:job-1', status: 'PROCESSING' },
      { isDeleted: true, status: 'UPLOADED' },
    ];

    it.each(SCOPES.flatMap((scope) => STATES.map((state) => [scope, state])))(
      'is not used, changed or fetched into: %j %j',
      async (scope, state) => {
        const world = createWorld();
        world.store({ ...scope, ...state });
        const before = structuredClone(world.only());
        await expect(world.importShared()).rejects.toThrow('already exists');
        expect(world.only()).toEqual(before);
        expect(world.web.fetched).toEqual([]);
      },
    );

    it.each(SCOPES)(
      'is not failed or finished once it moved to %j',
      async (scope) => {
        for (const isFailing of [true, false]) {
          const world = createWorld();
          world.web.during = () => {
            Object.assign(world.only(), scope);
            if (isFailing) throw new Error('Download unavailable');
          };
          await expect(world.importShared()).rejects.toThrow(
            isFailing ? 'Download unavailable' : 'stopped before it finished',
          );
          expect(world.only()).toMatchObject({
            ...scope,
            status: 'PROCESSING',
          });
        }
      },
    );
  });

  describe('using a source from the Library', () => {
    const REFUSAL = 'Source is not available in the active Library scope.';

    it.each([
      ['video', 'VIDEO'],
      ['image', 'IMAGE'],
      ['audio', 'AUDIO'],
      ['audio', 'VOICE'],
      ['audio', 'MUSIC'],
      [undefined, 'VIDEO'],
      [undefined, 'IMAGE'],
      [undefined, 'AUDIO'],
      [undefined, 'VOICE'],
      [undefined, 'MUSIC'],
    ] as const)('takes, for %s, one of kind %s', async (kind, category) => {
      const world = createWorld();
      world.store({ category });
      await expect(
        world.ingest({ ingredientId: 'cshared', kind }),
      ).resolves.toEqual({ ingredientId: 'cshared' });
      expect(world.web.fetched).toEqual([]);
    });

    it.each([
      { status: 'GENERATED' },
      { status: 'VALIDATED' },
      { cdnUrl: 'https://cdn.example/source', s3Key: null },
    ])('takes one with %j', async (row) => {
      const world = createWorld();
      world.store(row);
      await expect(world.ingest({ ingredientId: 'cshared' })).resolves.toEqual({
        ingredientId: 'cshared',
      });
    });

    it.each([
      { brandId: 'brand-2' },
      { brandId: null },
      { category: 'TEXT' },
      { id: 'other' },
      { isDeleted: true },
      { organizationId: 'org-2' },
      { s3Key: null },
      { status: 'FAILED' },
      { status: 'PROCESSING' },
    ])('refuses one with %j', async (row) => {
      const world = createWorld();
      world.store(row);
      await expect(world.ingest({ ingredientId: 'cshared' })).rejects.toThrow(
        REFUSAL,
      );
    });

    it.each([
      ['video', 'IMAGE'],
      ['image', 'VIDEO'],
      ['audio', 'VIDEO'],
    ] as const)('refuses, for %s, one of kind %s', async (kind, category) => {
      const world = createWorld();
      world.store({ category });
      await expect(
        world.ingest({ ingredientId: 'cshared', kind }),
      ).rejects.toThrow(REFUSAL);
    });

    it('takes one without a brand only in a thread without a brand', async () => {
      const world = createWorld();
      world.thread.brandId = null;
      world.store({ brandId: null });
      world.store({ id: 'branded' });
      const use = (ingredientId: string) =>
        world.ingest({ ingredientId }, { brandId: undefined });
      await expect(use('cshared')).resolves.toEqual({
        ingredientId: 'cshared',
      });
      await expect(use('branded')).rejects.toThrow(REFUSAL);
    });
  });
});
