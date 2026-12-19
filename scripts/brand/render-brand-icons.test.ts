import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  encodeIco,
  extractMarkPath,
  loadCanonicalSvg,
  svgWithFill,
} from './render-brand-icons';

const REPO_ROOT = path.resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../..',
);

describe('renderBrandIcons', () => {
  it('recolors the canonical mark without rewriting the path', () => {
    const source = loadCanonicalSvg(REPO_ROOT);
    const recolored = svgWithFill(source, '#ffffff');

    expect(extractMarkPath(recolored)).toBe(extractMarkPath(source));
    expect(recolored).toContain('fill="#ffffff"');
    expect(recolored).not.toContain('fill="#000000"');
  });

  it('writes an ICO directory that points at each image', () => {
    const images = [
      { png: Buffer.from('first'), size: 16 },
      { png: Buffer.from('second!'), size: 32 },
    ];
    const ico = encodeIco(images);

    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(2);
    images.forEach(({ png, size }, index) => {
      const entry = 6 + index * 16;
      const length = ico.readUInt32LE(entry + 8);
      const offset = ico.readUInt32LE(entry + 12);
      expect(ico.readUInt8(entry)).toBe(size);
      expect(ico.subarray(offset, offset + length)).toEqual(png);
    });
  });
});
