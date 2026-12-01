import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderGenerated, syncPrompts } from './sync-product-prompts';

const PROMPT = {
  cover: 'https://cdn.genfeed.ai/assets/cards/presets/studio-meme.webp',
  description: 'A short reaction with a quick setup and punchline.',
  key: 'studio-meme',
  label: 'Meme prompt',
  mediaType: 'video',
  text: 'Create a short reaction meme about your topic.',
};

const render = (prompt: unknown, keys = ['studio-meme']): string =>
  renderGenerated(keys, 'a'.repeat(40), '2026-12-01T09:00:00.000Z', () =>
    JSON.stringify(prompt),
  );

describe('renderGenerated', () => {
  it('records the commit and its date', () => {
    expect(render(PROMPT)).toContain(
      `export const PROMPT_CATALOG_SOURCE = { commit: '${'a'.repeat(40)}', committedAt: '2026-12-01T09:00:00.000Z' } as const;`,
    );
  });

  it('writes one prompt per line, in the order of the keys', () => {
    const generated = render(PROMPT);

    expect(generated).toContain('export const PROMPT_CATALOG_DATA');
    expect(generated).toContain(`  ${JSON.stringify(PROMPT)},`);
    expect(generated).toContain(`catalog@${'a'.repeat(40)}`);
  });

  it('refuses a cover that is not an unsigned image on the public CDN', () => {
    expect(() =>
      render({ ...PROMPT, cover: 'https://example.com/meme.webp' }),
    ).toThrow(/cover must be an unsigned/);
  });

  it('refuses examples on a prompt that does not say what it makes', () => {
    const { mediaType: _mediaType, ...withoutType } = PROMPT;

    expect(() =>
      render({
        ...withoutType,
        examples: [
          {
            alt: 'A man looks at burnt toast.',
            aspectRatio: '9:16',
            mediaType: 'video',
            posterUrl: 'https://cdn.genfeed.ai/p.webp',
            url: 'https://cdn.genfeed.ai/v.mp4',
          },
        ],
      }),
    ).toThrow(/examples need a mediaType/);
  });

  it('refuses a key that does not match the folder', () => {
    expect(() => render(PROMPT, ['other-key'])).toThrow(
      /key must match the folder/,
    );
  });
});

describe('syncPrompts', () => {
  it('leaves the pinned files untouched when a prompt is invalid', () => {
    const source = mkdtempSync(join(tmpdir(), 'catalog-'));
    const git = (...args: string[]): string =>
      execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' }).trim();
    git('init', '-q');
    git('remote', 'add', 'origin', 'https://github.com/genfeedai/catalog');
    mkdirSync(join(source, 'prompts/studio-meme'), { recursive: true });
    writeFileSync(
      join(source, 'prompts/studio-meme/prompt.json'),
      JSON.stringify({ ...PROMPT, text: '' }),
    );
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
    const pinned = ['prompts/catalog.lock.json'];
    const before = pinned.map((file) => readFileSync(join(root, file), 'utf8'));

    expect(() => syncPrompts(source, commit)).toThrow(
      /text must be a non-empty string/,
    );

    expect(
      pinned.map((file) => readFileSync(join(root, file), 'utf8')),
    ).toEqual(before);
  });
});
