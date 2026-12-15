import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkPins,
  renderGenerated,
  syncPresets,
} from './sync-product-presets';

const CLIP_EXAMPLE = {
  alt: 'A founder talks to camera.',
  aspectRatio: '9:16',
  mediaType: 'video',
  posterUrl: 'https://cdn.genfeed.ai/presets/poster.jpg',
  url: 'https://cdn.genfeed.ai/presets/clip.mp4',
};

const CATALOG = {
  groups: {
    ad: ['ad-one'],
    b2b: ['b2b-one'],
    cinematic: ['cinematic-one'],
    seasonal: ['seasonal-one'],
    'story-film': ['story-one'],
    studio: ['studio-one'],
  },
};

function render(
  examples: Record<string, unknown> = {},
  covers: Record<string, string> = {},
): string {
  const presets: Record<string, unknown> = {
    'ad/ad-one/preset.json': { key: 'ad-one' },
    'b2b/b2b-one/preset.json': { key: 'b2b-one', mediaType: 'image' },
    'cinematic/cinematic-one/preset.json': { key: 'cinematic-one' },
    'seasonal/seasonal-one/preset.json': {
      key: 'seasonal-one',
      type: 'image-edit',
    },
    'story-film/story-one/preset.json': { key: 'story-one', type: 'video' },
    'studio/studio-one/preset.json': { key: 'studio-one', type: 'image-edit' },
  };
  return renderGenerated(CATALOG, 'a'.repeat(40), (path) =>
    JSON.stringify({
      ...(presets[path] as object),
      ...(examples[path] ? { examples: examples[path] } : {}),
      ...(covers[path] ? { cover: covers[path] } : {}),
    }),
  );
}

describe('renderGenerated', () => {
  it('keeps examples out of the preset data and lists them by preset key', () => {
    const generated = render({ 'ad/ad-one/preset.json': [CLIP_EXAMPLE] });

    expect(generated).toContain('PRESET_EXAMPLE_DATA');
    expect(generated).toContain('"ad-one": [');
    expect(generated).not.toMatch(/"key": "ad-one",\s*"examples"/);
    expect(generated.match(/"examples"/g)).toBeNull();
  });

  it('writes an empty example map while no preset has an example', () => {
    expect(render()).toContain(
      'PRESET_EXAMPLE_DATA: Readonly<Record<string, readonly PresetExample[]>> = {};',
    );
  });

  it('refuses an example that is not on the public CDN', () => {
    expect(() =>
      render({
        'ad/ad-one/preset.json': [
          { ...CLIP_EXAMPLE, url: 'https://example.com/a.mp4' },
        ],
      }),
    ).toThrow(/ad\/ad-one\/preset.json: .*examples\[0\]\.url/);
  });

  it('refuses a video example on an image preset', () => {
    expect(() => render({ 'b2b/b2b-one/preset.json': [CLIP_EXAMPLE] })).toThrow(
      /mediaType must be image on a preset that makes image/,
    );
  });
  it('emits seasonal presets and validates their image-edit examples', () => {
    const generated = render();

    expect(generated).toContain('export const SEASONAL_PRESET_DATA = [');
    expect(generated).toContain('"key": "seasonal-one"');
    expect(() =>
      render({ 'seasonal/seasonal-one/preset.json': [CLIP_EXAMPLE] }),
    ).toThrow(/mediaType must be image on a preset that makes image-edit/);
  });
});

describe('preset covers', () => {
  const COVER = 'https://cdn.genfeed.ai/assets/cards/presets/ad-one.webp';

  it('keeps the cover out of the preset data and lists it by preset key', () => {
    const generated = render({}, { 'ad/ad-one/preset.json': COVER });

    expect(generated).toContain(
      `PRESET_COVER_DATA: Readonly<Record<string, string>> = {`,
    );
    expect(generated).toContain(`"ad-one": "${COVER}"`);
    expect(generated).not.toMatch(/"key": "ad-one",\s*"cover"/);
  });

  it('accepts numbered CDN cover revisions for cache busting', () => {
    const versioned =
      'https://cdn.genfeed.ai/assets/cards/presets/seasonal-one-3.webp';
    const generated = render(
      {},
      { 'seasonal/seasonal-one/preset.json': versioned },
    );

    expect(generated).toContain(`"seasonal-one": "${versioned}"`);
    expect(generated).not.toMatch(/"key": "seasonal-one",\s*"cover"/);
  });

  it('writes an empty cover map while no preset has a cover', () => {
    expect(render()).toContain(
      'PRESET_COVER_DATA: Readonly<Record<string, string>> = {};',
    );
  });

  it('refuses a cover that is not the preset key on the public CDN', () => {
    expect(() =>
      render(
        {},
        { 'ad/ad-one/preset.json': 'https://example.com/ad-one.webp' },
      ),
    ).toThrow(
      /ad\/ad-one\/preset.json: cover must be https:\/\/cdn\.genfeed\.ai\/assets\/cards\/presets\/ad-one\.webp/,
    );
    expect(() =>
      render({}, { 'ad/ad-one/preset.json': COVER.replace('ad-one', 'other') }),
    ).toThrow(/cover must be/);
  });
});

describe('syncPresets', () => {
  it('leaves the pinned files untouched when a preset example is invalid', () => {
    const source = mkdtempSync(join(tmpdir(), 'catalog-'));
    const git = (...args: string[]): string =>
      execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' }).trim();
    git('init', '-q');
    git('remote', 'add', 'origin', 'https://github.com/genfeedai/catalog');
    const write = (path: string, content: unknown): void => {
      mkdirSync(join(source, 'presets', path, '..'), { recursive: true });
      writeFileSync(join(source, 'presets', path), JSON.stringify(content));
    };
    write('catalog.json', { groups: CATALOG.groups });
    write('ad/ad-one/preset.json', {
      examples: [{ ...CLIP_EXAMPLE, posterUrl: undefined }],
      key: 'ad-one',
    });
    write('b2b/b2b-one/preset.json', { key: 'b2b-one', mediaType: 'image' });
    write('cinematic/cinematic-one/preset.json', { key: 'cinematic-one' });
    write('seasonal/seasonal-one/preset.json', {
      key: 'seasonal-one',
      type: 'image-edit',
    });
    write('story-film/story-one/preset.json', {
      key: 'story-one',
      type: 'video',
    });
    write('studio/studio-one/preset.json', {
      key: 'studio-one',
      type: 'image',
    });
    git('add', '-A');
    git(
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-q',
      '-m',
      'catalog',
    );
    const commit = git('rev-parse', 'HEAD');
    const root = join(import.meta.dirname, '..');
    const pinned = ['presets/catalog.lock.json', 'presets/catalog.json'];
    const before = pinned.map((file) => readFileSync(join(root, file), 'utf8'));

    expect(() => syncPresets(source, commit)).toThrow(/posterUrl/);

    expect(
      pinned.map((file) => readFileSync(join(root, file), 'utf8')),
    ).toEqual(before);
  });
});

describe('checkPins', () => {
  // A preset whose key extends another ("a" and "a-b") sorts differently by
  // folder than by path, and the repository now holds such a pair.
  it('accepts the presets pinned in this repository', () => {
    expect(() => checkPins()).not.toThrow();
  });
});
