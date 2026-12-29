import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalStorageProvider } from './local-storage.provider';

/**
 * The storage root sits inside the app's data directory, as on desktop: `..`
 * walks straight into the database folder and then the user's own files.
 */
let dataDir: string;
let baseDir: string;
let workDir: string;
let provider: LocalStorageProvider;

/** Every file below the test's disk, with its content. */
async function readDisk(): Promise<Record<string, string>> {
  const root = path.dirname(dataDir);
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
  return Object.fromEntries(
    await Promise.all(
      files.map(async (file) => [
        path.relative(root, file),
        await readFile(file, 'utf8'),
      ]),
    ),
  );
}

beforeEach(async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'storage-')));
  dataDir = path.join(root, 'Application Support');
  baseDir = path.join(dataDir, 'files');
  workDir = path.join(root, 'work');
  for (const dir of [
    path.join(baseDir, 'images/nested'),
    path.join(dataDir, 'files-sibling'),
    path.join(dataDir, 'pglite-db'),
    workDir,
  ]) {
    await mkdir(dir, { recursive: true });
  }
  await writeFile(path.join(baseDir, 'images/photo.png'), 'photo');
  await writeFile(path.join(baseDir, 'images/clip.mp4'), 'clip!!');
  await writeFile(path.join(baseDir, 'images/nested/deep.png'), 'deep');
  await writeFile(path.join(dataDir, 'files-sibling/secret.txt'), 'sibling');
  await writeFile(path.join(dataDir, 'pglite-db/postgres'), 'database');
  await writeFile(path.join(workDir, 'source.txt'), 'source');
  provider = new LocalStorageProvider(baseDir);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(path.dirname(dataDir), { force: true, recursive: true });
});

describe('LocalStorageProvider', () => {
  it('stores an upload and says where it is', async () => {
    await expect(
      provider.upload(Buffer.from('payload'), 'new/folder/ok.txt'),
    ).resolves.toBe('new/folder/ok.txt');

    expect(
      await readFile(path.join(baseDir, 'new/folder/ok.txt'), 'utf8'),
    ).toBe('payload');
    expect(await provider.exists('new/folder/ok.txt')).toBe(true);
  });

  it('copies a file in from the work folder and out again', async () => {
    const source = path.join(workDir, 'source.txt');
    const copy = path.join(workDir, 'out/copy.txt');

    await provider.uploadFromFile('copied/in.txt', source, workDir);
    await provider.download('copied/in.txt', copy, workDir);

    expect(await readFile(copy, 'utf8')).toBe('source');
  });

  it('deletes one file, and does not mind one that is gone', async () => {
    await provider.delete('images/photo.png');
    await expect(provider.delete('images/photo.png')).resolves.toBeUndefined();

    expect(await provider.exists('images/photo.png')).toBe(false);
    expect(await provider.exists('images/clip.mp4')).toBe(true);
  });

  it('lists the files of one folder, by type and by page', async () => {
    const paths = async (...args: Parameters<typeof provider.list>) =>
      (await provider.list(...args)).map((file) => file.path);

    expect((await paths('images')).sort()).toEqual([
      'images/clip.mp4',
      'images/photo.png',
    ]);
    expect(await provider.list('images', { type: 'image' })).toEqual([
      {
        modifiedAt: expect.any(Date),
        name: 'photo.png',
        path: 'images/photo.png',
        size: 5,
        type: 'image',
        url: '/local/images/photo.png',
      },
    ]);
    const pages = [
      ...(await paths('images', { limit: 1 })),
      ...(await paths('images', { limit: 1, offset: 1 })),
    ];
    expect(pages.sort()).toEqual(['images/clip.mp4', 'images/photo.png']);
    expect(await paths('missing')).toEqual([]);
  });

  it('lists every object below a prefix', async () => {
    const objects = await provider.listObjects('images');

    expect(objects.map(({ key, size }) => [key, size] as const).sort()).toEqual(
      [
        ['images/clip.mp4', 6],
        ['images/nested/deep.png', 4],
        ['images/photo.png', 5],
      ],
    );
    expect(await provider.listObjects('missing')).toEqual([]);
  });

  it('keeps files under the desktop data directory by default', async () => {
    vi.stubEnv('GENFEED_DESKTOP_DATA_DIR', dataDir);
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
    vi.stubEnv('GENFEED_CLOUD', '');
    vi.stubEnv('GENFEED_STORAGE_PATH', '');

    await new LocalStorageProvider().upload(
      Buffer.from('payload'),
      'photo.png',
    );

    expect(await readFile(path.join(baseDir, 'photo.png'), 'utf8')).toBe(
      'payload',
    );
  });
});

describe('LocalStorageProvider path containment', () => {
  const absolute = (name: string) => () => path.join(dataDir, name);

  /** Each of these leaves the storage root; all but two name a real file. */
  const ESCAPING_PATHS: [string, () => string][] = [
    ['the database', () => '../pglite-db/postgres'],
    ['a sibling with the same prefix', () => '../files-sibling/secret.txt'],
    ['a detour through a folder', () => 'images/../../pglite-db/postgres'],
    ['the parent folder', () => '..'],
    ['an absolute sibling path', absolute('files-sibling/secret.txt')],
    ['an absolute system path', () => '/etc/passwd'],
  ];

  it.each(ESCAPING_PATHS)(
    'refuses %s and leaves the disk alone',
    async (_, target) => {
      const before = await readDisk();
      const escaping = target();
      const source = path.join(workDir, 'source.txt');
      const outside = /must stay within/;

      await expect(
        provider.upload(Buffer.from('payload'), escaping),
      ).rejects.toThrow(outside);
      await expect(
        provider.uploadFromFile(escaping, source, workDir),
      ).rejects.toThrow(outside);
      await expect(
        provider.download(escaping, path.join(workDir, 'out.txt'), workDir),
      ).rejects.toThrow(outside);
      await expect(provider.delete(escaping)).rejects.toThrow(outside);
      await expect(provider.list(escaping)).rejects.toThrow(outside);
      await expect(provider.listObjects(escaping)).rejects.toThrow(outside);
      await expect(provider.exists(escaping)).rejects.toThrow(outside);

      expect(await readDisk()).toEqual(before);
    },
  );

  it.each(ESCAPING_PATHS)(
    'copies nothing between storage and %s',
    async (_, target) => {
      const before = await readDisk();
      // The work folder is the limit here, so aim out of that one.
      const escaping = path.resolve(baseDir, target());

      await expect(
        provider.download('images/photo.png', escaping, workDir),
      ).rejects.toThrow(/must stay within/);
      await expect(
        provider.uploadFromFile('stolen.txt', escaping, workDir),
      ).rejects.toThrow(/must stay within/);

      expect(await readDisk()).toEqual(before);
    },
  );

  it.each(['linked.txt', 'linked-dir/postgres'])(
    'does not follow the symbolic link in %s',
    async (filePath) => {
      const database = path.join(dataDir, 'pglite-db');
      await symlink(
        path.join(database, 'postgres'),
        path.join(baseDir, 'linked.txt'),
      );
      await symlink(database, path.join(baseDir, 'linked-dir'));
      const before = await readDisk();
      const linked = /must not traverse a symbolic link/;

      await expect(
        provider.upload(Buffer.from('payload'), filePath),
      ).rejects.toThrow(linked);
      await expect(
        provider.download(filePath, path.join(workDir, 'out.txt'), workDir),
      ).rejects.toThrow(linked);
      await expect(provider.delete(filePath)).rejects.toThrow(linked);

      expect(await readDisk()).toEqual(before);
    },
  );

  it('refuses a path that is not text', async () => {
    await expect(
      provider.upload(Buffer.from('payload'), null as unknown as string),
    ).rejects.toThrow(/must be a string/);
  });
});
