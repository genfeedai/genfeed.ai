import { readFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const MARK_PATH_DATA_PATTERN = /M2360 4944[^"']+/;
const FILL_ATTRIBUTE_PATTERN = /fill="[^"]+"/;

export const CANONICAL_LOGO_PATH = 'apps/web/public/logo.svg';

/**
 * The one Genfeed app tile: a white G on a plain black square. Every tile below
 * is this drawing at another size. The ratio is the visible width of the G
 * over the width of the tile.
 */
export const APP_TILE_MARK_RATIO = 0.59;

/** Generated vector copy of the tile, for uses outside this repository. */
export const APP_TILE_PATH = 'scripts/brand/app-tile.svg';

/** The G is 485.6 units wide in the 500-unit viewBox of the canonical mark. */
const MARK_VIEWBOX = 500;
const MARK_INK_WIDTH = 485.6;
const TILE_VIEWBOX = 1024;

export const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 } as const;

export const MARK_SOURCE_FILES = [
  CANONICAL_LOGO_PATH,
  APP_TILE_PATH,
  'packages/helpers/src/ui/icons/brands/genfeed-icon.ts',
  'apps/marketing/src/components/og/brand-mark.tsx',
  'apps/desktop/src/main/boot-screen.ts',
] as const;

/** Per-app public copies of the retired animated brand loader. */
export const FORBIDDEN_PUBLIC_LOADER_FILES = [
  'apps/web/public/loading.svg',
  'apps/marketing/public/loading.svg',
] as const;

/** Expo web reads `favicon.png`. The `.ico` was a leftover copy of the Next favicon. */
export const FORBIDDEN_MOBILE_FAVICON_ICO =
  'apps/mobile/assets/images/favicon.ico';

/** Transparent layers that a platform composes itself. */
export type BrandRasterId =
  | 'mobileAdaptiveIcon'
  | 'mobileSplashLight'
  | 'mobileSplashDark'
  | 'mobileNotification';

export type BrandTileId =
  | 'desktopAppIcon'
  | 'extensionIcon'
  | 'mobileAppIcon'
  | 'mobileFavicon'
  | 'pwaAny192'
  | 'pwaAny512'
  | 'pwaAppleTouch'
  | 'pwaMaskable192'
  | 'pwaMaskable512';

export type RasterBackground = {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly alpha: number;
};

export type BrandRasterSpec = {
  readonly background: RasterBackground;
  readonly canvas: number;
  readonly fill: string;
  readonly markSize: number;
};

export const BRAND_RASTER_SPECS: Record<BrandRasterId, BrandRasterSpec> = {
  mobileAdaptiveIcon: {
    background: TRANSPARENT,
    canvas: 1024,
    fill: '#ffffff',
    markSize: 560,
  },
  mobileNotification: {
    background: TRANSPARENT,
    canvas: 96,
    fill: '#ffffff',
    markSize: 72,
  },
  mobileSplashDark: {
    background: TRANSPARENT,
    canvas: 512,
    fill: '#ffffff',
    markSize: 320,
  },
  mobileSplashLight: {
    background: TRANSPARENT,
    canvas: 512,
    fill: '#000000',
    markSize: 320,
  },
};

export const BRAND_RASTER_FILES: Record<BrandRasterId, string> = {
  mobileAdaptiveIcon: 'apps/mobile/assets/images/adaptive-icon.png',
  mobileNotification: 'apps/mobile/assets/images/notification-icon.png',
  mobileSplashDark: 'apps/mobile/assets/images/splash-icon-dark.png',
  mobileSplashLight: 'apps/mobile/assets/images/splash-icon.png',
};

export type BrandTileSpec = {
  readonly canvas: number;
  readonly file: string;
  /** Corner radius of the tile, for platforms that do not mask icons. */
  readonly cornerRadius?: number;
  /** Outline that keeps the black tile visible on dark browser chrome. */
  readonly edge?: string;
  /** Tile size when the platform wants transparent space around it. */
  readonly tileSize?: number;
};

export const BRAND_TILE_SPECS: Record<BrandTileId, BrandTileSpec> = {
  // macOS icon grid: an 824 px rounded plate on a 1024 px canvas.
  desktopAppIcon: {
    canvas: 1024,
    cornerRadius: 185,
    file: 'apps/desktop/assets/app-icon.png',
    tileSize: 824,
  },
  // Chrome Web Store: 96 px of artwork inside a 128 px canvas.
  extensionIcon: {
    canvas: 512,
    edge: '#3f3f3f',
    file: 'apps/extension/assets/icon.png',
    tileSize: 384,
  },
  mobileAppIcon: { canvas: 1024, file: 'apps/mobile/assets/images/icon.png' },
  mobileFavicon: {
    canvas: 48,
    file: 'apps/mobile/assets/images/favicon.png',
  },
  pwaAny192: {
    canvas: 192,
    file: 'apps/web/public/assets/pwa/app/icon-192x192.png',
  },
  pwaAny512: {
    canvas: 512,
    file: 'apps/web/public/assets/pwa/app/icon-512x512.png',
  },
  pwaAppleTouch: {
    canvas: 180,
    file: 'apps/web/public/assets/pwa/app/apple-touch-icon.png',
  },
  pwaMaskable192: {
    canvas: 192,
    file: 'apps/web/public/assets/pwa/app/icon-maskable-192x192.png',
  },
  pwaMaskable512: {
    canvas: 512,
    file: 'apps/web/public/assets/pwa/app/icon-maskable-512x512.png',
  },
};

export const FAVICON_SIZES = [16, 32, 48] as const;

export const FAVICON_FILES = [
  'apps/docs/public/favicon.ico',
  'apps/marketing/public/favicon.ico',
  'apps/web/public/favicon.ico',
] as const;

/** The MCP server inlines these tiles to serve them from its own origin. */
export const MCP_ICON_FILE = 'apps/server/mcp/src/mcp/brand-icons.ts';

export const MCP_ICON_TILES = {
  GENFEED_ICON_192_PNG_BASE64: 'pwaAny192',
  GENFEED_ICON_512_PNG_BASE64: 'pwaAny512',
} as const satisfies Record<string, BrandTileId>;

export function extractMarkPath(source: string): string {
  const match = source.match(MARK_PATH_DATA_PATTERN);
  if (!match) {
    throw new Error('official Genfeed mark path not found');
  }
  return match[0];
}

export function loadCanonicalSvg(root: string): string {
  return readFileSync(path.join(root, CANONICAL_LOGO_PATH), 'utf8');
}

export function appTileSvg(markSvg: string): string {
  const scale = (TILE_VIEWBOX * APP_TILE_MARK_RATIO) / MARK_INK_WIDTH;
  const offset = (TILE_VIEWBOX - MARK_VIEWBOX * scale) / 2;
  const transform = `translate(${offset.toFixed(3)},${(TILE_VIEWBOX - offset).toFixed(3)}) scale(${(scale / 10).toFixed(6)},${(-scale / 10).toFixed(6)})`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${TILE_VIEWBOX} ${TILE_VIEWBOX}">
  <title>Genfeed</title>
  <rect width="${TILE_VIEWBOX}" height="${TILE_VIEWBOX}" fill="#000000"/>
  <path fill="#ffffff" transform="${transform}" d="${extractMarkPath(markSvg)}"/>
</svg>
`;
}

export function svgWithFill(svg: string, fill: string): string {
  if (!svg.includes('fill="')) {
    throw new Error('canonical SVG is missing a fill');
  }
  return svg.replace(FILL_ATTRIBUTE_PATTERN, `fill="${fill}"`);
}

export function svgAtSize(svg: string, px: number): string {
  return svg.replace('<svg ', `<svg width="${px}" height="${px}" `);
}

export async function rasterizeMark(options: {
  background: RasterBackground;
  canvas: number;
  fill: string;
  markSize: number;
  sourceSvg: string;
}): Promise<Buffer> {
  const svg = svgAtSize(
    svgWithFill(options.sourceSvg, options.fill),
    options.markSize,
  );
  const mark = await sharp(Buffer.from(svg)).png().toBuffer();
  return sharp({
    create: {
      background: options.background,
      channels: 4,
      height: options.canvas,
      width: options.canvas,
    },
  })
    .composite([{ gravity: 'centre', input: mark }])
    .png()
    .toBuffer();
}

export async function renderBrandRaster(
  sourceSvg: string,
  id: BrandRasterId,
): Promise<Buffer> {
  const spec = BRAND_RASTER_SPECS[id];
  return rasterizeMark({
    background: spec.background,
    canvas: spec.canvas,
    fill: spec.fill,
    markSize: spec.markSize,
    sourceSvg,
  });
}

export async function renderAppTile(
  markSvg: string,
  spec: Omit<BrandTileSpec, 'file'>,
): Promise<Buffer> {
  const size = spec.tileSize ?? spec.canvas;
  const tile = sharp(Buffer.from(svgAtSize(appTileSvg(markSvg), size)));
  if (size === spec.canvas) {
    return tile.removeAlpha().png().toBuffer();
  }

  const overlays: sharp.OverlayOptions[] = [];
  if (spec.edge) {
    overlays.push({
      input: Buffer.from(
        `<svg width="${size}" height="${size}"><rect x="1" y="1" width="${size - 2}" height="${size - 2}" fill="none" stroke="${spec.edge}" stroke-width="2"/></svg>`,
      ),
    });
  }
  if (spec.cornerRadius) {
    overlays.push({
      blend: 'dest-in',
      input: Buffer.from(
        `<svg width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${spec.cornerRadius}"/></svg>`,
      ),
    });
  }
  const margin = (spec.canvas - size) / 2;
  return tile
    .composite(overlays)
    .extend({
      background: TRANSPARENT,
      bottom: margin,
      left: margin,
      right: margin,
      top: margin,
    })
    .png()
    .toBuffer();
}

/** Packs PNG images into an ICO: a 6-byte header, then 16 bytes per image. */
export function encodeIco(
  images: readonly { readonly png: Buffer; readonly size: number }[],
): Buffer {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  let offset = header.length;
  images.forEach(({ png, size }, index) => {
    const entry = 6 + index * 16;
    header.writeUInt8(size, entry);
    header.writeUInt8(size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(({ png }) => png)]);
}

export async function renderFavicon(markSvg: string): Promise<Buffer> {
  return encodeIco(
    await Promise.all(
      FAVICON_SIZES.map(async (size) => ({
        png: await sharp(
          await renderAppTile(markSvg, {
            canvas: size,
          }),
        )
          .ensureAlpha()
          .png()
          .toBuffer(),
        size,
      })),
    ),
  );
}

export function readInlinedIcon(source: string, name: string): string {
  const match = source.match(new RegExp(`const ${name} =\\s*'([^']+)'`));
  if (!match) {
    throw new Error(`${name} not found in ${MCP_ICON_FILE}`);
  }
  return match[1];
}
