import { describe, expect, it } from 'vitest';
import { composeContentHarnessBrief } from '../src/compose';
import { INSTAGRAM_PLATFORM_HARNESS_PACK } from '../src/platforms/instagram';
import { LINKEDIN_PLATFORM_HARNESS_PACK } from '../src/platforms/linkedin';
import { TIKTOK_PLATFORM_HARNESS_PACK } from '../src/platforms/tiktok';
import { YOUTUBE_PLATFORM_HARNESS_PACK } from '../src/platforms/youtube';
import { ContentHarnessRegistry } from '../src/registry';
import { ruleCoversSubject } from '../src/rules';
import type {
  ContentHarnessContribution,
  ContentHarnessPack,
} from '../src/types';

async function compose(
  pack: ContentHarnessPack,
  platform: string,
  identityContribution?: ContentHarnessContribution,
) {
  const registry = new ContentHarnessRegistry();
  registry.registerPack(pack);
  return composeContentHarnessBrief(registry, {
    identityContribution,
    intent: { contentType: 'post', objective: 'engagement', platform },
  });
}

function everyLine(brief: Awaited<ReturnType<typeof compose>>): string {
  return [
    ...brief.systemDirectives,
    ...brief.styleDirectives,
    ...brief.guardrails,
  ].join('\n');
}

describe('brand rules over platform defaults', () => {
  it('leaves every hashtag line out of an Instagram brief for a brand that bans hashtags', async () => {
    const brief = await compose(INSTAGRAM_PLATFORM_HARNESS_PACK, 'instagram', {
      styleDirectives: ['No emoji, no hashtags.'],
    });

    const packLines = everyLine(brief)
      .split('\n')
      .filter((line) => line !== 'No emoji, no hashtags.');
    expect(packLines.filter((line) => /hashtag/i.test(line))).toEqual([]);
    expect(brief.styleDirectives).toContain('No emoji, no hashtags.');
  });

  it('keeps the hashtag default for a brand with no rule on hashtags', async () => {
    const brief = await compose(INSTAGRAM_PLATFORM_HARNESS_PACK, 'instagram', {
      styleDirectives: ['Short, punchy sentences.'],
    });

    expect(brief.guardrails.join('\n')).toContain('hashtags');
  });

  it('asks for a three to five word caption and hashtags in a first comment when the brand has no rule on either', async () => {
    const brief = await compose(INSTAGRAM_PLATFORM_HARNESS_PACK, 'instagram', {
      styleDirectives: ['Short, punchy sentences.'],
    });

    expect(brief.styleDirectives.join('\n')).toContain(
      'caption in three to five words',
    );
    expect(brief.guardrails.join('\n')).toContain(
      'Hashtags go in the first comment, not the caption',
    );
    expect(brief.guardrails.join('\n')).toContain('First comment:');
  });

  it('follows a brand that puts hashtags back in the caption and asks for a longer description', async () => {
    const brief = await compose(INSTAGRAM_PLATFORM_HARNESS_PACK, 'instagram', {
      styleDirectives: [
        'Put hashtags at the end of the caption.',
        'Write the description in two to three sentences.',
      ],
    });

    const text = everyLine(brief);
    expect(text).not.toContain('first comment');
    expect(text).not.toContain('First comment:');
    expect(text).not.toContain('three to five words');
    expect(brief.styleDirectives).toContain(
      'Put hashtags at the end of the caption.',
    );
    expect(brief.styleDirectives).toContain(
      'Write the description in two to three sentences.',
    );
  });

  it('keeps the network character limit whatever the brand says', async () => {
    const brief = await compose(INSTAGRAM_PLATFORM_HARNESS_PACK, 'instagram', {
      styleDirectives: ['Captions: no hashtags, as long as you like.'],
    });

    expect(brief.guardrails).toContain(
      'Stay within 2200 characters for the caption.',
    );
  });

  it('replaces the caption-length default with the brand caption length', async () => {
    const brief = await compose(INSTAGRAM_PLATFORM_HARNESS_PACK, 'instagram', {
      styleDirectives: ['Captions run four words at most.'],
    });

    expect(brief.styleDirectives.join('\n')).not.toContain('first 125');
    expect(brief.styleDirectives).toContain('Captions run four words at most.');
  });

  it('keeps the TikTok legal restrictions when the brand says anything about them', async () => {
    const brief = await compose(TIKTOK_PLATFORM_HARNESS_PACK, 'tiktok', {
      guardrails: ['Never mention paid partnerships; keep captions short.'],
    });

    expect(brief.guardrails.join('\n')).toContain('Disclose paid partnerships');
    expect(brief.styleDirectives.join('\n')).not.toContain(
      'Keep the caption short',
    );
  });

  it.each([
    [LINKEDIN_PLATFORM_HARNESS_PACK, 'linkedin'],
    [YOUTUBE_PLATFORM_HARNESS_PACK, 'youtube'],
  ] as const)(
    'drops the %s hashtag default when the brand sets its own',
    async (pack, platform) => {
      const brief = await compose(pack, platform, {
        guardrails: ['Always end with exactly two hashtags.'],
      });

      expect(brief.guardrails.filter((line) => /hashtag/i.test(line))).toEqual([
        'Always end with exactly two hashtags.',
      ]);
    },
  );

  it('states the order of authority once on every brief', async () => {
    const brief = await compose(INSTAGRAM_PLATFORM_HARNESS_PACK, 'instagram');

    expect(brief.ruleAuthority).toContain('most specific first');
    expect(brief.ruleAuthority).toContain('Restrictions');
    expect(everyLine(brief)).not.toContain('most specific first');
  });

  it('does not read a list of phrases to avoid as a rule on a subject', () => {
    expect(
      ruleCoversSubject('Do not sound like: hashtag-stuffed.', 'hashtags'),
    ).toBe(false);
    expect(ruleCoversSubject('Avoid phrase: link in bio.', 'links')).toBe(
      false,
    );
    expect(
      ruleCoversSubject('Keep sentences near five words.', 'caption-length'),
    ).toBe(false);
  });
});
