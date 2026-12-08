import type { PromptCatalogPrompt } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import { describe, expect, it } from 'vitest';
import {
  filterPromptGallery,
  promptGalleryTitle,
  promptTextForBar,
} from './prompt-gallery.util';

const prompt = (
  overrides: Partial<PromptCatalogPrompt> & { key: string },
): PromptCatalogPrompt => ({
  description: 'A description',
  label: overrides.key,
  text: 'Text',
  ...overrides,
});

describe('prompt gallery helpers', () => {
  it('strips the trailing "prompt" from a title', () => {
    expect(
      promptGalleryTitle(prompt({ key: 'a', label: 'Screen demo prompt' })),
    ).toBe('Screen demo');
    expect(
      promptGalleryTitle(prompt({ key: 'b', label: 'Prompting tips' })),
    ).toBe('Prompting tips');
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
      filterPromptGallery(prompts, { makes: 'all', query: '' }),
    ).toHaveLength(2);
    expect(
      filterPromptGallery(prompts, { makes: 'video', query: '' }).map(
        (p) => p.key,
      ),
    ).toEqual(['a']);
    expect(
      filterPromptGallery(prompts, { makes: 'all', query: ' STILL ' }).map(
        (p) => p.key,
      ),
    ).toEqual(['b']);
    expect(
      filterPromptGallery(prompts, { makes: 'image', query: 'demo' }),
    ).toEqual([]);
  });

  describe('promptTextForBar', () => {
    const talkingHead = [
      'Create a {{aspectRatio}} video lasting {{duration}} seconds.',
      '{{referenceRoles}}',
      'Say "{{dialogue}}".',
      '{{lensMm}} mm lens; compose for {{aspectRatio}}.',
      '{{qualityLook}}',
    ].join('\n\n');

    it('reads the aspect ratio and the duration from the prompt bar', () => {
      expect(
        promptTextForBar(talkingHead, { aspectRatio: '9:16', duration: 8 }),
      ).toBe(
        [
          'Create a 9:16 video lasting 8 seconds.',
          'Say "{{dialogue}}".',
          '35 mm lens; compose for 9:16.',
          'cinematic',
        ].join('\n\n'),
      );
    });

    it('drops the reference-roles block and keeps the dialogue to type over', () => {
      const text = promptTextForBar(talkingHead, {});
      expect(text).not.toContain('referenceRoles');
      expect(text).toContain('{{dialogue}}');
    });

    it('keeps a marker the bar has no answer for', () => {
      expect(promptTextForBar('{{aspectRatio}} for {{duration}}s', {})).toBe(
        '{{aspectRatio}} for {{duration}}s',
      );
    });

    it('leaves a prompt with no markers alone', () => {
      expect(promptTextForBar('Create a wide banner.', {})).toBe(
        'Create a wide banner.',
      );
    });
  });
});
