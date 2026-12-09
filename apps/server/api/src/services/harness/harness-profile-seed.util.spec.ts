import {
  type HarnessPackSeed,
  mergeSeedIntoExistingExamples,
  packSeedMatchesBrand,
  packSeedToProfilePayload,
  reconcileSeedRules,
} from '@api/services/harness/harness-profile-seed.util';
import { describe, expect, it } from 'vitest';

const seed: HarnessPackSeed = {
  antiExamples: ['generic AI spam'],
  audienceHint: 'founders',
  brandIds: ['brand-1'],
  brandName: 'genfeed.ai',
  brandSlugs: ['genfeed'],
  doNotSoundLike: ['wrapper marketing'],
  examples: ['Ship the OS, not another wrapper.', 'TODO: ignore me'],
  handles: ['@genfeedai'],
  id: 'genfeed-brand',
  offer: 'content OS',
  styleDirectives: ['premium product-led', 'anti-generic'],
  systemDirectives: ['Infrastructure for brand-native content'],
};

describe('harness-profile-seed.util', () => {
  it('matches brands by id, slug, or label', () => {
    expect(packSeedMatchesBrand(seed, { id: 'brand-1', label: 'Other' })).toBe(
      true,
    );
    expect(
      packSeedMatchesBrand(seed, { id: 'x', slug: 'genfeed', label: 'x' }),
    ).toBe(true);
    expect(packSeedMatchesBrand(seed, { id: 'x', label: 'genfeed.ai' })).toBe(
      true,
    );
    expect(packSeedMatchesBrand(seed, { id: 'x', label: 'Nope' })).toBe(false);
  });

  it('maps a pack seed into a harness profile payload and drops TODO examples', () => {
    const payload = packSeedToProfilePayload(seed, 'brand-1');
    expect(payload.brandId).toBe('brand-1');
    expect(payload.examples.good).toEqual([
      'Ship the OS, not another wrapper.',
    ]);
    expect(payload.examples.avoid).toEqual(['generic AI spam']);
    expect(payload.voice.bannedPhrases).toContain('wrapper marketing');
    expect(payload.thesis.offers).toEqual(['content OS']);
    expect(payload.handles.handle1).toBe('@genfeedai');
  });

  it('keeps every style, system and evaluation line in a list of its own kind', () => {
    const payload = packSeedToProfilePayload(
      {
        ...seed,
        evaluationCriteria: ['Hook lands in the first line', 'No hashtags'],
        styleDirectives: ['one', 'two', 'three', 'four', 'five'],
      },
      'brand-1',
    );

    expect(payload.rules).toEqual({
      evaluationCriteria: ['Hook lands in the first line', 'No hashtags'],
      styleDirectives: ['one', 'two', 'three', 'four', 'five'],
      systemDirectives: ['Infrastructure for brand-native content'],
    });
    expect(payload.seedRules.guardrails).toEqual([
      'Do not sound like: wrapper marketing.',
    ]);
    expect(payload.guardrails).toEqual([
      'Do not sound like: wrapper marketing.',
    ]);
    expect(payload.voice).toEqual({ bannedPhrases: ['wrapper marketing'] });
    expect(payload.thesis).toEqual({ offers: ['content OS'] });
  });

  it('deduplicates guardrails when seed.guardrails already contains formatted doNotSoundLike lines', () => {
    const payload = packSeedToProfilePayload(
      {
        ...seed,
        guardrails: [
          'Do not sound like: wrapper marketing.',
          'Prefer specificity.',
        ],
      },
      'brand-1',
    );

    expect(payload.guardrails).toEqual([
      'Do not sound like: wrapper marketing.',
      'Prefer specificity.',
    ]);
  });

  describe('reconcileSeedRules', () => {
    it('adds new seed lines and keeps lines saved in the app', () => {
      expect(
        reconcileSeedRules(['Saved in the app'], ['Old seed'], ['New seed']),
      ).toEqual(['Saved in the app', 'New seed']);
    });

    it('removes a line the previous seed wrote and the seed dropped', () => {
      expect(
        reconcileSeedRules(
          ['Old seed', 'Saved in the app', 'Kept seed'],
          ['Old seed', 'Kept seed'],
          ['Kept seed'],
        ),
      ).toEqual(['Saved in the app', 'Kept seed']);
    });

    it('replaces a changed line with its new text', () => {
      expect(
        reconcileSeedRules(
          ['Caption: 10 words'],
          ['Caption: 10 words'],
          ['Caption: 3 words'],
        ),
      ).toEqual(['Caption: 3 words']);
    });

    it('does not repeat a line that differs only in case or spacing', () => {
      expect(
        reconcileSeedRules(['No  Hashtags'], undefined, ['no hashtags']),
      ).toEqual(['No  Hashtags']);
    });
  });

  it('merges seed examples into existing profile examples without duplicates', () => {
    const merged = mergeSeedIntoExistingExamples(
      { avoid: ['generic AI spam'], good: ['Existing on-brand line'] },
      seed,
    );
    expect(merged.good).toEqual([
      'Existing on-brand line',
      'Ship the OS, not another wrapper.',
    ]);
    expect(merged.avoid).toEqual(['generic AI spam']);
  });
});
