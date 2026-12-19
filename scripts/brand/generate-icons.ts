/**
 * Rasterize OS/store chrome from the canonical mark at
 * `apps/web/public/logo.svg` (byte-identical to CDN
 * `/assets/branding/logo.svg`). Runtime UI keeps reading the CDN; these files
 * exist because App Store, Play, Chromium, and MCP clients read icons from the
 * binary, not the network.
 *
 * Usage: bun run scripts/brand/generate-icons.ts
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP_TILE_PATH,
  appTileSvg,
  BRAND_RASTER_FILES,
  BRAND_TILE_SPECS,
  type BrandRasterId,
  FAVICON_FILES,
  loadCanonicalSvg,
  MCP_ICON_FILE,
  MCP_ICON_TILES,
  readInlinedIcon,
  renderAppTile,
  renderBrandRaster,
  renderFavicon,
} from './render-brand-icons';

const REPO_ROOT = path.resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../..',
);

export async function generateBrandIcons(root: string): Promise<string[]> {
  const sourceSvg = loadCanonicalSvg(root);
  const written: string[] = [];

  const write = (relativePath: string, content: Buffer | string) => {
    const absolutePath = path.join(root, relativePath);
    mkdirSync(path.dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content);
    written.push(relativePath);
  };

  for (const id of Object.keys(BRAND_RASTER_FILES) as BrandRasterId[]) {
    write(BRAND_RASTER_FILES[id], await renderBrandRaster(sourceSvg, id));
  }

  write(APP_TILE_PATH, appTileSvg(sourceSvg));

  for (const spec of Object.values(BRAND_TILE_SPECS)) {
    write(spec.file, await renderAppTile(sourceSvg, spec));
  }

  const favicon = await renderFavicon(sourceSvg);
  for (const relativePath of FAVICON_FILES) {
    write(relativePath, favicon);
  }

  let mcpSource = readFileSync(path.join(root, MCP_ICON_FILE), 'utf8');
  for (const [name, id] of Object.entries(MCP_ICON_TILES)) {
    const png = await renderAppTile(sourceSvg, BRAND_TILE_SPECS[id]);
    mcpSource = mcpSource.replace(
      readInlinedIcon(mcpSource, name),
      png.toString('base64'),
    );
  }
  write(MCP_ICON_FILE, mcpSource);

  return written;
}

if (import.meta.main) {
  const written = await generateBrandIcons(REPO_ROOT);
  for (const relativePath of written) {
    console.log(relativePath);
  }
}
