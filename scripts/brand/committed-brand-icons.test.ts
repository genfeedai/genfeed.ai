import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  APP_TILE_MARK_RATIO,
  APP_TILE_PATH,
  appTileSvg,
  BRAND_RASTER_FILES,
  BRAND_TILE_SPECS,
  type BrandRasterId,
  CANONICAL_LOGO_PATH,
  extractMarkPath,
  FAVICON_FILES,
  FAVICON_SIZES,
  FORBIDDEN_MOBILE_FAVICON_ICO,
  FORBIDDEN_PUBLIC_LOADER_FILES,
  loadCanonicalSvg,
  MARK_SOURCE_FILES,
  MCP_ICON_FILE,
  MCP_ICON_TILES,
  readInlinedIcon,
  renderAppTile,
  renderBrandRaster,
} from './render-brand-icons';

const REPO_ROOT = path.resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../..',
);

const MOBILE_RASTER_FILES = [
  BRAND_TILE_SPECS.mobileAppIcon.file,
  BRAND_RASTER_FILES.mobileAdaptiveIcon,
  BRAND_RASTER_FILES.mobileSplashLight,
  BRAND_RASTER_FILES.mobileSplashDark,
  BRAND_RASTER_FILES.mobileNotification,
  BRAND_TILE_SPECS.mobileFavicon.file,
] as const;

async function countMintPixels(png: Buffer): Promise<number> {
  const { data, info } = await sharp(png).raw().toBuffer({
    resolveWithObject: true,
  });
  let count = 0;
  for (let index = 0; index < data.length; index += info.channels) {
    const red = data[index];
    const green = data[index + 1];
    const blue = data[index + 2];
    const alpha = info.channels === 4 ? data[index + 3] : 255;
    if (alpha > 128 && green > 140 && green > red + 25 && green > blue + 25) {
      count += 1;
    }
  }
  return count;
}

async function samplePng(
  png: Buffer,
  x: number,
  y: number,
): Promise<readonly [number, number, number, number]> {
  const { data, info } = await sharp(png).raw().toBuffer({
    resolveWithObject: true,
  });
  const index = (y * info.width + x) * info.channels;
  return [
    data[index],
    data[index + 1],
    data[index + 2],
    info.channels === 4 ? data[index + 3] : 255,
  ];
}

/** Mean channel difference, so codec or CPU rounding does not count as drift. */
async function meanDifference(left: Buffer, right: Buffer): Promise<number> {
  const [a, b] = await Promise.all(
    [left, right].map((png) =>
      sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
    ),
  );
  expect([a.info.width, a.info.height]).toEqual([b.info.width, b.info.height]);
  let total = 0;
  for (let index = 0; index < a.data.length; index += 1) {
    total += Math.abs(a.data[index] - b.data[index]);
  }
  return total / a.data.length;
}

/** Width of the white G in pixels. */
async function markWidth(png: Buffer): Promise<number> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({
    resolveWithObject: true,
  });
  let left = info.width;
  let right = -1;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index] > 128 && data[index + 3] > 128) {
      const x = (index / 4) % info.width;
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  return right - left + 1;
}

const MAX_MEAN_DIFFERENCE = 0.5;

describe('committed brand icons', () => {
  it('keeps every inlined mark on the canonical SVG path', () => {
    const canonical = extractMarkPath(
      readFileSync(path.join(REPO_ROOT, CANONICAL_LOGO_PATH), 'utf8'),
    );

    for (const relativePath of MARK_SOURCE_FILES) {
      const source = readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
      expect(extractMarkPath(source), relativePath).toBe(canonical);
    }
  });

  it('does not keep a public loading.svg now that loaders use the shared spinner', () => {
    for (const relativePath of FORBIDDEN_PUBLIC_LOADER_FILES) {
      expect(existsSync(path.join(REPO_ROOT, relativePath)), relativePath).toBe(
        false,
      );
    }
  });

  it('does not ship a leftover mobile favicon.ico next to favicon.png', () => {
    expect(existsSync(path.join(REPO_ROOT, FORBIDDEN_MOBILE_FAVICON_ICO))).toBe(
      false,
    );
  });

  it('does not ship the unofficial mint G on mobile store chrome', async () => {
    for (const relativePath of MOBILE_RASTER_FILES) {
      const png = readFileSync(path.join(REPO_ROOT, relativePath));
      expect(await countMintPixels(png), relativePath).toBe(0);
    }
  });

  it('renders the mobile app icon as a white official G on opaque black', async () => {
    const png = readFileSync(
      path.join(REPO_ROOT, BRAND_TILE_SPECS.mobileAppIcon.file),
    );
    const metadata = await sharp(png).metadata();

    expect(metadata.width).toBe(1024);
    expect(metadata.height).toBe(1024);

    const corner = await samplePng(png, 0, 0);
    const center = await samplePng(png, 512, 512);

    expect(corner[0]).toBeLessThan(20);
    expect(corner[1]).toBeLessThan(20);
    expect(corner[2]).toBeLessThan(20);
    expect(corner[3]).toBe(255);
    expect(center[0]).toBeGreaterThan(240);
    expect(center[1]).toBeGreaterThan(240);
    expect(center[2]).toBeGreaterThan(240);
  });

  it('keeps light splash and adaptive foreground on transparent canvas', async () => {
    const splash = await samplePng(
      readFileSync(path.join(REPO_ROOT, BRAND_RASTER_FILES.mobileSplashLight)),
      0,
      0,
    );
    const adaptive = await samplePng(
      readFileSync(path.join(REPO_ROOT, BRAND_RASTER_FILES.mobileAdaptiveIcon)),
      0,
      0,
    );

    expect(splash[3]).toBe(0);
    expect(adaptive[3]).toBe(0);
  });

  it('keeps the vector tile in step with the generator', () => {
    expect(readFileSync(path.join(REPO_ROOT, APP_TILE_PATH), 'utf8')).toBe(
      appTileSvg(loadCanonicalSvg(REPO_ROOT)),
    );
  });

  it.each(Object.values(BRAND_TILE_SPECS))(
    'draws $file from the app tile',
    async (spec) => {
      const committed = readFileSync(path.join(REPO_ROOT, spec.file));
      const rendered = await renderAppTile(loadCanonicalSvg(REPO_ROOT), spec);
      expect(await meanDifference(committed, rendered)).toBeLessThan(
        MAX_MEAN_DIFFERENCE,
      );

      const tileSize = spec.tileSize ?? spec.canvas;
      const share = (await markWidth(committed)) / tileSize;
      expect(Math.abs(share - APP_TILE_MARK_RATIO)).toBeLessThanOrEqual(
        1.5 / tileSize,
      );
    },
  );

  it.each(Object.keys(BRAND_RASTER_FILES) as BrandRasterId[])(
    'draws %s from the canonical mark',
    async (id) => {
      const committed = readFileSync(
        path.join(REPO_ROOT, BRAND_RASTER_FILES[id]),
      );
      const rendered = await renderBrandRaster(loadCanonicalSvg(REPO_ROOT), id);
      expect(await meanDifference(committed, rendered)).toBeLessThan(
        MAX_MEAN_DIFFERENCE,
      );
    },
  );

  it('fills the square where the platform applies its own mask', async () => {
    for (const spec of Object.values(BRAND_TILE_SPECS)) {
      const png = readFileSync(path.join(REPO_ROOT, spec.file));
      expect(await samplePng(png, 0, 0), spec.file).toEqual(
        'tileSize' in spec ? [0, 0, 0, 0] : [0, 0, 0, 255],
      );
    }
  });

  it.each(FAVICON_FILES)('draws every size in %s', async (relativePath) => {
    const ico = readFileSync(path.join(REPO_ROOT, relativePath));
    expect(ico.readUInt16LE(4)).toBe(FAVICON_SIZES.length);

    for (const [index, size] of FAVICON_SIZES.entries()) {
      const entry = 6 + index * 16;
      const offset = ico.readUInt32LE(entry + 12);
      const png = ico.subarray(offset, offset + ico.readUInt32LE(entry + 8));
      const rendered = await renderAppTile(loadCanonicalSvg(REPO_ROOT), {
        canvas: size,
      });
      expect(await meanDifference(png, rendered)).toBeLessThan(
        MAX_MEAN_DIFFERENCE,
      );
    }
  });

  it('serves the same tiles from the MCP server', () => {
    const source = readFileSync(path.join(REPO_ROOT, MCP_ICON_FILE), 'utf8');
    for (const [name, id] of Object.entries(MCP_ICON_TILES)) {
      const png = readFileSync(path.join(REPO_ROOT, BRAND_TILE_SPECS[id].file));
      expect(readInlinedIcon(source, name) === png.toString('base64')).toBe(
        true,
      );
    }
  });
});
