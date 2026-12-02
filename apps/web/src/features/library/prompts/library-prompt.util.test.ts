import type { PromptCatalogPrompt } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import { describe, expect, it } from 'vitest';
import {
  fillLibraryPrompt,
  filterLibraryPrompts,
  libraryPromptTitle,
  libraryPromptValueLabel,
  libraryPromptValueNames,
} from './library-prompt.util';

const prompt = (
  overrides: Partial<PromptCatalogPrompt> & { key: string },
): PromptCatalogPrompt => ({
  description: 'A description',
  label: overrides.key,
  text: 'Text',
  ...overrides,
});

describe('library prompt helpers', () => {
  it('strips the trailing "prompt" from a title', () => {
    expect(
      libraryPromptTitle(prompt({ key: 'a', label: 'Screen demo prompt' })),
    ).toBe('Screen demo');
    expect(
      libraryPromptTitle(prompt({ key: 'b', label: 'Prompting tips' })),
    ).toBe('Prompting tips');
  });

  it('lists each value once, in order of appearance', () => {
    expect(
      libraryPromptValueNames('{{duration}} s, {{aspectRatio}}, {{duration}}'),
    ).toEqual(['duration', 'aspectRatio']);
    expect(libraryPromptValueNames('No values here')).toEqual([]);
  });

  it('spaces a camel-case value name', () => {
    expect(libraryPromptValueLabel('aspectRatio')).toBe('Aspect ratio');
    expect(libraryPromptValueLabel('lensMm')).toBe('Lens mm');
    expect(libraryPromptValueLabel('dialogue')).toBe('Dialogue');
  });

  it('fills the values it has and keeps the markers it has not', () => {
    expect(
      fillLibraryPrompt('{{aspectRatio}} for {{duration}}s, {{aspectRatio}}', {
        aspectRatio: ' 9:16 ',
        duration: '  ',
      }),
    ).toBe('9:16 for {{duration}}s, 9:16');
  });

  it('filters by what it makes and by words in the label or description', () => {
    const prompts = [
      prompt({
        description: 'Narrated demo',
        key: 'a',
        label: 'Screen demo',
        mediaType: 'video',
      }),
      prompt({
        description: 'A product still',
        key: 'b',
        label: 'Packshot',
        mediaType: 'image',
      }),
    ];
    expect(
      filterLibraryPrompts(prompts, { makes: 'all', query: '' }),
    ).toHaveLength(2);
    expect(
      filterLibraryPrompts(prompts, { makes: 'video', query: '' }).map(
        (p) => p.key,
      ),
    ).toEqual(['a']);
    expect(
      filterLibraryPrompts(prompts, { makes: 'all', query: ' STILL ' }).map(
        (p) => p.key,
      ),
    ).toEqual(['b']);
    expect(
      filterLibraryPrompts(prompts, { makes: 'image', query: 'demo' }),
    ).toEqual([]);
  });
});
