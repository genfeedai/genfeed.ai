import {
  existsSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import { ScratchSweepService } from '@files/cron/scratch-sweep.service';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';

vi.mock('@files/constants/path.constants', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const { join } = await import('node:path');
  const sandbox = fs.mkdtempSync(join(os.tmpdir(), 'scratch-sweep-'));
  return { FILES_TMP_ROOT: join(sandbox, 'app', 'public', 'tmp') };
});

const HOUR = 60 * 60 * 1000;
const app = path.resolve(FILES_TMP_ROOT, '..', '..');
const sandbox = path.dirname(app);
/** Every file written by a test is a day old or more at this moment. */
const tomorrow = () => Date.now() + 25 * HOUR;

function write(file: string): string {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, 'media');
  return file;
}

const scratch = (name: string) => path.join(FILES_TMP_ROOT, name);

describe('ScratchSweepService', () => {
  let logger: MockLogger;
  let storagePath: string;
  let sweeper: ScratchSweepService;

  beforeEach(() => {
    rmSync(app, { force: true, recursive: true });
    rmSync(path.join(sandbox, 'data'), { force: true, recursive: true });
    mkdirSync(FILES_TMP_ROOT, { recursive: true });
    storagePath = path.join(sandbox, 'data', 'files');
    logger = createMockLogger();
    sweeper = new ScratchSweepService(
      { get: () => storagePath } as never,
      logger,
    );
  });

  afterAll(() => {
    rmSync(sandbox, { force: true, recursive: true });
  });

  it('removes day-old files at any depth and leaves the directories', async () => {
    const output = write(scratch('merge/ingredient-1/output.mp4'));
    const upload = write(scratch('loose.bin'));

    await expect(sweeper.sweep(tomorrow())).resolves.toBe(2);

    expect(existsSync(output)).toBe(false);
    expect(existsSync(upload)).toBe(false);
    expect(existsSync(path.dirname(output))).toBe(true);
  });

  it('keeps a file written within the last day', async () => {
    const output = write(scratch('captions/ingredient-1/output.mp4'));

    await expect(sweeper.sweep(Date.now() + 23 * HOUR)).resolves.toBe(0);

    expect(existsSync(output)).toBe(true);
  });

  it('keeps a new download that carries an old modified time', async () => {
    const download = write(scratch('clips/source.mp4'));
    utimesSync(download, new Date('2020-01-01'), new Date('2020-01-01'));

    await expect(sweeper.sweep(Date.now() + HOUR)).resolves.toBe(0);

    expect(existsSync(download)).toBe(true);
  });

  it('follows no link out of the scratch directory', async () => {
    const outside = write(path.join(sandbox, 'data', 'other', 'keep.mp4'));
    symlinkSync(path.dirname(outside), scratch('linked-directory'));
    symlinkSync(outside, scratch('linked-file.mp4'));

    await expect(sweeper.sweep(tomorrow())).resolves.toBe(0);

    expect(existsSync(outside)).toBe(true);
    expect(existsSync(scratch('linked-file.mp4'))).toBe(true);
  });

  it('sweeps nothing when the scratch directory is itself a link', async () => {
    const elsewhere = write(path.join(sandbox, 'data', 'other', 'keep.mp4'));
    rmSync(FILES_TMP_ROOT, { recursive: true });
    symlinkSync(path.dirname(elsewhere), FILES_TMP_ROOT);

    await expect(sweeper.sweep(tomorrow())).resolves.toBe(0);

    expect(existsSync(elsewhere)).toBe(true);
  });

  it('removes scratch and keeps media stored beside it on the same disk', async () => {
    const media = write(path.join(storagePath, 'ingredients/videos/a.mp4'));
    const output = write(scratch('merge/output.mp4'));

    await expect(sweeper.sweep(tomorrow())).resolves.toBe(1);

    expect(existsSync(media)).toBe(true);
    expect(existsSync(output)).toBe(false);
  });

  it('keeps media when the storage directory is inside the scratch directory', async () => {
    storagePath = scratch('library');
    const media = write(path.join(storagePath, 'ingredients/videos/a.mp4'));
    const output = write(scratch('merge/output.mp4'));

    await expect(sweeper.sweep(tomorrow())).resolves.toBe(1);

    expect(existsSync(media)).toBe(true);
    expect(existsSync(output)).toBe(false);
  });

  it('keeps media reached through a storage path that links into scratch', async () => {
    const media = write(scratch('library/a.mp4'));
    mkdirSync(path.dirname(storagePath), { recursive: true });
    symlinkSync(path.dirname(media), storagePath);

    await expect(sweeper.sweep(tomorrow())).resolves.toBe(0);

    expect(existsSync(media)).toBe(true);
  });

  it.each([
    ['is the storage directory', () => FILES_TMP_ROOT],
    ['is inside the storage directory', () => app],
  ])(
    'sweeps nothing when the scratch directory %s',
    async (_case, resolveStorage) => {
      storagePath = resolveStorage();
      const media = write(scratch('ingredients/videos/a.mp4'));

      await expect(sweeper.sweep(tomorrow())).resolves.toBe(0);

      expect(existsSync(media)).toBe(true);
    },
  );

  it('does nothing before the scratch directory exists', async () => {
    rmSync(FILES_TMP_ROOT, { recursive: true });

    await expect(sweeper.sweep(tomorrow())).resolves.toBe(0);
  });

  it('sweeps every hour while the module is up', async () => {
    vi.useFakeTimers({
      now: tomorrow(),
      toFake: ['Date', 'setInterval', 'clearInterval'],
    });
    const output = write(scratch('merge/output.mp4'));
    const sweep = vi.spyOn(sweeper, 'sweep');
    try {
      sweeper.onModuleInit();
      await vi.advanceTimersByTimeAsync(HOUR);
      await sweep.mock.results[0]?.value;

      expect(existsSync(output)).toBe(false);

      sweeper.onModuleDestroy();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
