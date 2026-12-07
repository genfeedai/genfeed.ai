import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readSvgBytes } from '@files/services/upload/svg-input.util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe('readSvgBytes', () => {
  let directory: string;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'svg-input-'));
  });

  afterAll(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  it('returns the buffer an upload already holds', async () => {
    const body = Buffer.from('<svg/>');
    await expect(readSvgBytes({ body })).resolves.toBe(body);
  });

  it('reads an SVG file into a buffer', async () => {
    const filePath = join(directory, 'logo.svg');
    await writeFile(filePath, '<svg/>');

    await expect(readSvgBytes({ filePath })).resolves.toEqual(
      Buffer.from('<svg/>'),
    );
  });

  it('refuses an SVG file over the size limit', async () => {
    const filePath = join(directory, 'big.svg');
    await writeFile(filePath, Buffer.alloc(10 * 1024 * 1024 + 1));

    await expect(readSvgBytes({ filePath })).rejects.toThrow(/too large/);
  });

  it('returns nothing when the upload has neither a buffer nor a file', async () => {
    await expect(readSvgBytes({})).resolves.toBeUndefined();
  });
});
