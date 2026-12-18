#!/usr/bin/env bun
/**
 * Capture the mocked website product screenshots via Playwright app-core (no
 * live backend). README screenshots come from `bun run readme:capture`.
 *
 * Starts `apps/web` with the hermetic Playwright auth bypass, intercepts
 * mock CDN media with local placeholder images, and writes frames to
 * apps/marketing/.marketing-assets/site/products/.
 *
 * Usage: bun run website:capture-products
 *        bun run home:capture-screens   (homepage set, 2x, to
 *                                        apps/marketing/.home-screens/)
 */
import { spawn } from 'node:child_process';
import { readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const PNG_EXTENSION_PATTERN = /\.png$/;

const repoRoot = path.resolve(import.meta.dir, '..');

type ConvertedSet = 'home' | 'website';

// biome-ignore lint/suspicious/noUndeclaredEnvVars: not a turbo task
const requestedSet = process.env.CAPTURE_SET;
const captureSet: ConvertedSet = requestedSet === 'home' ? 'home' : 'website';

const SET_CONFIG: Record<ConvertedSet, { dir: string; quality: number }> = {
  home: { dir: 'apps/marketing/.home-screens', quality: 82 },
  website: {
    dir: 'apps/marketing/.marketing-assets/site/products',
    quality: 86,
  },
};

const child = spawn(
  'bunx',
  [
    'playwright',
    'test',
    '--config=playwright/configs/playwright-readme-capture.config.ts',
    'playwright/e2e/readme/capture-readme-assets.spec.ts',
  ],
  {
    cwd: repoRoot,
    env: {
      ...process.env,
      CAPTURE_SET: captureSet,
      // biome-ignore lint/suspicious/noUndeclaredEnvVars: not a turbo task
      APP_BASE_URL: process.env.APP_BASE_URL || 'http://127.0.0.1:3000',
      NEXT_PUBLIC_PLAYWRIGHT_BANNER_SKIP: 'true',
      NEXT_PUBLIC_PLAYWRIGHT_TEST: 'true',
      PLAYWRIGHT_APP_COMMAND:
        // biome-ignore lint/suspicious/noUndeclaredEnvVars: not a turbo task
        process.env.PLAYWRIGHT_APP_COMMAND ||
        'bun run --cwd apps/web dev:debug -- --hostname ::',
      PLAYWRIGHT_TEST: 'true',
    },
    stdio: 'inherit',
  },
);

/**
 * The website and home sets ship as WebP: Playwright only writes PNG, so convert each
 * capture beside itself and drop the PNG.
 */
async function convertCapturesToWebp(): Promise<void> {
  const { dir, quality } = SET_CONFIG[captureSet];
  const directory = path.join(repoRoot, dir);
  const files = await readdir(directory);

  for (const file of files.filter((name) => name.endsWith('.png'))) {
    const source = path.join(directory, file);
    await sharp(source)
      .webp({ quality })
      .toFile(source.replace(PNG_EXTENSION_PATTERN, '.webp'));
    await unlink(source);
  }
}

child.on('exit', async (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  if (code === 0) {
    await convertCapturesToWebp();
  }
  process.exit(code ?? 1);
});
