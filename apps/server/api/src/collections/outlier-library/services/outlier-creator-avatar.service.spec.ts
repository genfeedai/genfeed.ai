import { OutlierCreatorAvatarService } from '@api/collections/outlier-library/services/outlier-creator-avatar.service';
import { OutlierLibraryService } from '@api/collections/outlier-library/services/outlier-library.service';
import { Platform } from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';

const CDN = 'https://cdn.test';
const PICTURE = 'https://p16.tiktokcdn.test/pictures/one.jpeg?x-expires=1';
const PICTURE_SIGNED_AGAIN =
  'https://p16.tiktokcdn.test/pictures/one.jpeg?x-expires=2';
const NEW_PICTURE = 'https://p16.tiktokcdn.test/pictures/two.jpeg?x-expires=3';

interface Row {
  avatarStorageKey: string | null;
  avatarUrl: string | null;
  handle: string;
  id: string;
  isDeleted: boolean;
  status: string;
}

/** One creator row and a file store, with the conditions the writes rely on. */
function makeWorld() {
  const row: Row = {
    avatarStorageKey: null,
    avatarUrl: null,
    handle: 'chef',
    id: 'creator-1',
    isDeleted: false,
    status: 'active',
  };
  const stored = new Set<string>();
  const hooks: { duringUpload?: () => Promise<void>; failDelete?: boolean } =
    {};

  const prisma = {
    $transaction: vi.fn(async (writes: Promise<unknown>[]) =>
      Promise.all(writes),
    ),
    outlierCreator: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      findFirst: vi.fn(async ({ where }: { where: Partial<Row> }) =>
        where.id === row.id ? { ...row } : null,
      ),
      findMany: vi.fn(async () => [{ ...row }]),
      updateMany: vi.fn(
        async ({
          data,
          where,
        }: {
          data: Partial<Row>;
          where: { avatarStorageKey?: string | null; status?: object };
        }) => {
          const isRefused =
            (where.status && row.status === 'removed') ||
            ('avatarStorageKey' in where &&
              where.avatarStorageKey !== row.avatarStorageKey);
          if (isRefused) {
            return { count: 0 };
          }
          Object.assign(row, data);
          return { count: 1 };
        },
      ),
    },
    outlierPost: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    outlierVideoAnalysis: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };
  const uploadToS3 = vi.fn(async (name: string, type: string) => {
    const s3Key = `ingredients/${type}/${name}`;
    stored.add(s3Key);
    await hooks.duringUpload?.();
    return { publicUrl: `${CDN}/${s3Key}`, s3Key };
  });
  const files = {
    deleteStoredObject: vi.fn(async (key: string) => {
      if (hooks.failDelete) {
        throw new Error('storage is down');
      }
      stored.delete(key);
    }),
    uploadToS3,
  };
  const avatars = new OutlierCreatorAvatarService(
    prisma as never,
    files as never,
    { warn: vi.fn() } as never,
  );
  const library = new OutlierLibraryService(prisma as never, avatars);
  const remove = () =>
    library.removeCreator({ handle: 'chef', platform: Platform.TIKTOK });
  return { avatars, hooks, remove, row, stored, uploadToS3 };
}

describe('OutlierCreatorAvatarService', () => {
  it('shows the stored copy, under the prefix every response signs', async () => {
    const { avatars, row, stored } = makeWorld();

    await avatars.store(row.id, PICTURE);

    expect(row.avatarUrl).toMatch(
      /^https:\/\/cdn\.test\/ingredients\/social-avatars\/outlier-creator-1-/,
    );
    expect([...stored]).toEqual([row.avatarStorageKey]);
  });

  it('copies the same picture once, however often its link is signed again', async () => {
    const { avatars, row, uploadToS3 } = makeWorld();
    await avatars.store(row.id, PICTURE);
    const { avatarUrl } = row;

    await avatars.store(row.id, PICTURE_SIGNED_AGAIN);

    expect(row.avatarUrl).toBe(avatarUrl);
    expect(uploadToS3).toHaveBeenCalledTimes(1);
  });

  it('gives a new picture a new address and deletes the old file', async () => {
    const { avatars, row, stored } = makeWorld();
    await avatars.store(row.id, PICTURE);
    const { avatarUrl } = row;

    await avatars.store(row.id, NEW_PICTURE);

    expect(row.avatarUrl).not.toBe(avatarUrl);
    expect([...stored]).toEqual([row.avatarStorageKey]);
  });

  it('shows the platform link while no copy could be made, and never replaces a copy with it', async () => {
    const { avatars, row, uploadToS3 } = makeWorld();
    uploadToS3.mockRejectedValueOnce(new Error('download failed'));
    await avatars.store(row.id, PICTURE);
    expect(row.avatarUrl).toBe(PICTURE);

    await avatars.store(row.id, PICTURE);
    const { avatarUrl } = row;
    uploadToS3.mockRejectedValueOnce(new Error('download failed'));
    await avatars.store(row.id, NEW_PICTURE);

    expect(row.avatarUrl).toBe(avatarUrl);
    expect(avatarUrl).toContain(CDN);
  });

  it("never copies a platform's default picture", async () => {
    const { avatars, row, stored } = makeWorld();

    await avatars.store(
      row.id,
      'https://abs.twimg.test/default_profile_images/default.png',
    );

    expect(row.avatarUrl).toBeNull();
    expect(stored.size).toBe(0);
  });
});

describe('OutlierLibraryService.removeCreator and the stored picture', () => {
  it('deletes the file and forgets where it was', async () => {
    const { avatars, remove, row, stored } = makeWorld();
    await avatars.store(row.id, PICTURE);

    await remove();

    expect(stored.size).toBe(0);
    expect(row).toMatchObject({
      avatarStorageKey: null,
      avatarUrl: null,
      status: 'removed',
    });
  });

  it('leaves no file when the creator is removed while the picture is copied', async () => {
    const { avatars, hooks, remove, row, stored } = makeWorld();
    hooks.duringUpload = remove;

    await avatars.store(row.id, PICTURE);

    expect(stored.size).toBe(0);
    expect(row.avatarUrl).toBeNull();
  });

  it('reports a file it could not delete, hides the creator, and finishes when asked again', async () => {
    const { avatars, hooks, remove, row, stored } = makeWorld();
    await avatars.store(row.id, PICTURE);
    hooks.failDelete = true;

    await expect(remove()).rejects.toThrow('storage is down');
    expect(row.status).toBe('removed');
    expect([...stored]).toEqual([row.avatarStorageKey]);

    hooks.failDelete = false;
    await remove();
    expect(stored.size).toBe(0);
    expect(row.avatarStorageKey).toBeNull();
  });
});
