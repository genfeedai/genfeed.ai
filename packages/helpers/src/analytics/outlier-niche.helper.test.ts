import { OUTLIER_NICHES } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import {
  classifyOutlierNiche,
  matchOutlierNiches,
  postMatchesOutlierNiche,
} from './outlier-niche.helper';

describe('classifyOutlierNiche', () => {
  it('names the niche most of a creator’s hashtags point to', () => {
    expect(
      classifyOutlierNiche([
        '#fitness',
        'Gym',
        '#workout',
        '#fyp',
        '#viral',
        '#foodie',
      ]),
    ).toBe('fitness');
  });

  it('counts a hashtag once for every post that uses it', () => {
    expect(
      classifyOutlierNiche([
        '#dogsoftiktok',
        '#dogsoftiktok',
        '#dogsoftiktok',
        '#recipe',
      ]),
    ).toBe('pets');
  });

  it('matches a long word inside a longer hashtag but a short word only whole', () => {
    expect(
      classifyOutlierNiche(['#fitnessjourney', '#gym', '#workoutroutine']),
    ).toBe('fitness');
    // `ai` must not match `#paid`, `#said` or `#main`.
    expect(
      classifyOutlierNiche(['#paid', '#said', '#main'], { minMatches: 1 }),
    ).toBeNull();
    expect(classifyOutlierNiche(['#ai'], { minMatches: 1 })).toBe('ai');
  });

  it('gives nothing when too few tags name a niche, or two niches tie', () => {
    expect(classifyOutlierNiche(['#fyp', '#viral', '#foryou'])).toBeNull();
    expect(classifyOutlierNiche(['#gym', '#recipe'])).toBeNull();
    expect(
      classifyOutlierNiche(['#gym', '#workout', '#recipe', '#cooking']),
    ).toBeNull();
  });

  it('lets a brand’s own keywords decide with one match', () => {
    expect(
      classifyOutlierNiche(['dog treats', 'puppy training'], { minMatches: 1 }),
    ).toBeNull();
    expect(classifyOutlierNiche(['skincare'], { minMatches: 1 })).toBe(
      'beauty',
    );
  });

  it('lists every niche the tags name, the most named first', () => {
    expect(matchOutlierNiches(['#recipe', '#gym', '#workout'])).toEqual([
      'fitness',
      'food',
    ]);
    expect(matchOutlierNiches(['#fyp'])).toEqual([]);
  });

  it('reaches every niche on the hashtag of its own name', () => {
    for (const niche of OUTLIER_NICHES) {
      expect(classifyOutlierNiche([`#${niche}`], { minMatches: 1 })).toBe(
        niche,
      );
    }
  });
});

describe('postMatchesOutlierNiche', () => {
  it('requires evidence in the post itself and ignores mentions, URLs and cut words', () => {
    for (const caption of [
      'Paid help',
      '@ai free help',
      'https://x.test/ai',
      'ai…',
      'Bantuan gratis',
    ]) {
      expect(postMatchesOutlierNiche('ai', caption, ['#fyp'])).toBe(false);
    }
    expect(postMatchesOutlierNiche('ai', 'My AI setup', [])).toBe(true);
    expect(
      postMatchesOutlierNiche('ai', 'Machine learning for beginners', []),
    ).toBe(true);
    expect(postMatchesOutlierNiche('ai', null, ['#ChatGPT'])).toBe(true);
    expect(postMatchesOutlierNiche('pets', 'A new category', [])).toBe(false);
  });
});
