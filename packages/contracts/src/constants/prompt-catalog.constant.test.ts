import { describe, expect, it } from 'vitest';
import { promptCatalogProblems } from './prompt-catalog.constant';

const PROMPT = {
  cover: 'https://cdn.genfeed.ai/assets/cards/presets/studio-meme.webp',
  description: 'A short reaction with a quick setup and punchline.',
  key: 'studio-meme',
  label: 'Meme prompt',
  mediaType: 'video',
  text: 'Create a short reaction meme about your topic.',
};

const VIDEO_EXAMPLE = {
  alt: 'A man looks at burnt toast.',
  aspectRatio: '9:16',
  mediaType: 'video',
  posterUrl: 'https://cdn.genfeed.ai/examples/toast.webp',
  url: 'https://cdn.genfeed.ai/examples/toast.mp4',
};

describe('promptCatalogProblems', () => {
  it('accepts a prompt with a cover and a video example', () => {
    expect(
      promptCatalogProblems({ ...PROMPT, examples: [VIDEO_EXAMPLE] }),
    ).toEqual([]);
  });

  it('accepts a prompt that is only text', () => {
    const { cover: _cover, mediaType: _mediaType, ...plain } = PROMPT;

    expect(promptCatalogProblems(plain)).toEqual([]);
  });

  it('names an empty field and an unknown field', () => {
    expect(promptCatalogProblems({ ...PROMPT, extra: 1, text: ' ' })).toEqual([
      'extra is not a known field',
      'text must be a non-empty string',
    ]);
  });

  it('refuses a signed or foreign cover', () => {
    expect(
      promptCatalogProblems({
        ...PROMPT,
        cover: 'https://cdn.genfeed.ai/a.webp?Signature=x',
      }),
    ).toHaveLength(1);
    expect(
      promptCatalogProblems({ ...PROMPT, cover: 'https://example.com/a.webp' }),
    ).toHaveLength(1);
  });

  it('applies the preset example rules to its examples', () => {
    expect(
      promptCatalogProblems({
        ...PROMPT,
        examples: [{ ...VIDEO_EXAMPLE, mediaType: 'image' }],
      }),
    ).toContain(
      'examples[0].mediaType must be video on a preset that makes video',
    );
  });
});
