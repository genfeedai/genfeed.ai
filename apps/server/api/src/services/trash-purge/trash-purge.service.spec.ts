import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { TrashPurgeService } from '@api/services/trash-purge/trash-purge.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
} from '@api/shared/testing/in-memory-tables';
import { TRASH_RETENTION_DAYS } from '@genfeedai/contracts/constants';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.unmock('@genfeedai/prisma');

const RUN_START = new Date('2026-12-29T02:00:00.000Z');
/** A long run reaches the item well after it started. */
const CLAIMED_AT = new Date('2026-12-29T02:25:00.000Z');

describe('TrashPurgeService', () => {
  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', '1');
    vi.useFakeTimers({ now: CLAIMED_AT, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  /** One item past its 30 days, and the mark it carries during each delete. */
  function createWorld(
    deleteFile: () => void = () => undefined,
    trashedAt = new Date('2026-11-01T00:00:00.000Z'),
  ) {
    const post = (table: string) => ({
      from: 'id',
      isMany: true as const,
      table,
      to: 'ingredientId',
    });
    const tables = createInMemoryTables({
      relations: {
        ingredient: {
          postEntities: post('post'),
          postLinks: post('postLink'),
        },
      },
    });
    const item = tables.insert('ingredient', {
      category: 'IMAGE',
      isDeleted: true,
      organizationId: 'org-1',
      storagePurgedAt: null,
      trashedAt,
    });
    const marks: unknown[] = [];
    const files = {
      deleteStoredObject: async () => {
        marks.push(item.storagePurgedAt);
        deleteFile();
      },
    };
    const service = new TrashPurgeService(
      asPrismaService(createInMemoryPrisma(tables) as object),
      files as Partial<FilesClientService> as FilesClientService,
      createMockLogger(),
    );
    return { item, marks, service };
  }

  // An import of the same source waits for the files from this time on.
  it('marks an item with the time its delete starts, not the start of the run', async () => {
    const { item, marks, service } = createWorld();

    expect(await service.sweep(RUN_START)).toEqual({ failed: 0, purged: 1 });

    expect(marks).toEqual([CLAIMED_AT, CLAIMED_AT]);
    expect(item.storagePurgedAt).toEqual(CLAIMED_AT);
  });

  // The apps promise this many days to restore an item, so the sweep keeps to it.
  it('keeps an item for the days the apps promise, then deletes it', async () => {
    const promisedEnd = RUN_START.getTime() - TRASH_RETENTION_DAYS * 86_400_000;
    const early = createWorld(undefined, new Date(promisedEnd + 60_000));
    const due = createWorld(undefined, new Date(promisedEnd - 60_000));

    expect(await early.service.sweep(RUN_START)).toEqual({
      failed: 0,
      purged: 0,
    });
    expect(await due.service.sweep(RUN_START)).toEqual({
      failed: 0,
      purged: 1,
    });
  });

  it('takes the mark back when a delete fails', async () => {
    const { item, marks, service } = createWorld(() => {
      throw new Error('storage is down');
    });

    expect(await service.sweep(RUN_START)).toEqual({ failed: 1, purged: 0 });

    expect(marks).toEqual([CLAIMED_AT]);
    expect(item.storagePurgedAt).toBeNull();
  });
});
