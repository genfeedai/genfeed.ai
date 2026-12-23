import {
  BRAND_COPY_CHECK_VERSION,
  checkBrandCopy,
} from '@api/services/brand-copy-check/brand-copy-check.util';
import { describe, expect, it } from 'vitest';

const GUARDRAILS = [
  'Do not discuss: Politics',
  'Never claim: Cures anxiety',
  'Never write: game changer',
  'Avoid phrase: synergy.',
  'Stay within 2200 characters for the caption.',
];

describe('checkBrandCopy', () => {
  it('passes copy that breaks nothing and lists every rule it ran', () => {
    const check = checkBrandCopy({
      contentType: 'post',
      guardrails: GUARDRAILS,
      platform: 'instagram',
      text: 'Monday, again.',
    });

    expect(check).toEqual({
      checkedRules: ['banned_wording', 'channel_length', 'channel_hashtags'],
      ruleSetVersion: BRAND_COPY_CHECK_VERSION,
      status: 'passed',
      violations: [],
    });
  });

  it.each([
    [
      'A real Game Changer for teams.',
      'banned_phrase',
      'Never write: game changer',
      'game changer',
    ],
    [
      'Pure synergy, every day.',
      'banned_phrase',
      'Avoid phrase: synergy.',
      'synergy',
    ],
    [
      'This cures anxiety in a week.',
      'banned_claim',
      'Never claim: Cures anxiety',
      'Cures anxiety',
    ],
    [
      'Our take on politics today.',
      'banned_topic',
      'Do not discuss: Politics',
      'Politics',
    ],
  ])(
    'flags %j and returns the rule text so the copy can be fixed',
    (text, rule, ruleText, offendingText) => {
      const check = checkBrandCopy({
        contentType: 'post',
        guardrails: GUARDRAILS,
        text,
      });

      expect(check.status).toBe('needs_review');
      expect(check.violations).toEqual([
        expect.objectContaining({ offendingText, rule, ruleText }),
      ]);
    },
  );

  it('flags copy over the channel character limit and past the hashtag limit', () => {
    const check = checkBrandCopy({
      contentType: 'post',
      guardrails: [],
      platform: 'instagram',
      text: `${'a'.repeat(2300)} #one #two #three #four #five #six`,
    });

    expect(check.status).toBe('needs_review');
    expect(check.violations.map((violation) => violation.ruleText)).toEqual([
      'Stay within 2200 characters.',
      'Use at most 5 hashtags.',
    ]);
    expect(check.violations[1]?.offendingText).toBe('#six');
  });

  it('leaves out the channel rules when no channel is named', () => {
    const check = checkBrandCopy({
      contentType: 'post',
      guardrails: [],
      text: 'a'.repeat(5000),
    });

    expect(check.checkedRules).toEqual(['banned_wording']);
    expect(check.status).toBe('passed');
  });

  it('flags drafting notes in an article', () => {
    const check = checkBrandCopy({
      contentType: 'article',
      guardrails: [],
      text: '<h2>What we could not verify</h2><p>Pricing.</p>',
    });

    expect(check.checkedRules).toContain('reader_copy');
    expect(check.violations).toEqual([
      expect.objectContaining({
        offendingText: 'the section "What we could not verify"',
        rule: 'guardrail',
      }),
    ]);
  });

  it('does not hold a stand-alone X post to 280 characters', () => {
    const check = checkBrandCopy({
      contentType: 'post',
      guardrails: [],
      platform: 'twitter',
      text: 'a'.repeat(281),
    });

    expect(check.checkedRules).toContain('channel_length');
    expect(check.violations).toEqual([]);
  });
});
