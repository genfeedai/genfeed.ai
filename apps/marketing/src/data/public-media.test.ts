// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

it('keeps replaceable media on the CDN and offline shell assets local', () => {
  const roots = [
    'apps/marketing/public',
    'apps/web/public',
    'apps/mobile/assets/presets',
    'docs/assets',
  ];
  const media = /\.(?:png|jpe?g|avif|gif|webp|svg|mp4|mov|webm|mp3|wav)$/i;
  const unexpected = roots
    .flatMap((root) => {
      const dir = resolve(process.cwd(), '../..', root);
      if (!existsSync(dir)) return [];
      return readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .filter((path) => media.test(path))
        .map((path) => `${root}/${path}`);
    })
    .filter(
      (path) =>
        !path.startsWith('apps/web/public/assets/pwa/') &&
        path !== 'apps/web/public/logo.svg' &&
        path !== 'apps/web/public/sounds/task-complete.mp3',
    );
  expect(
    unexpected,
    'Upload media to cdn.genfeed.ai/assets and reference it with cdnAsset',
  ).toEqual([]);
});
