import {
  countSpokenWords,
  findScriptAnswerFailures,
  findScriptRuleFailures,
} from '@api/services/output-check/script-check.util';
import { describe, expect, it } from 'vitest';

const words = (count: number) => Array(count).fill('word').join(' ');
const codes = (content: string, request: { durationSeconds?: number } = {}) =>
  findScriptRuleFailures(content, { topic: 't', ...request }, [
    'Never write: game changer.',
  ]).map(({ code }) => code);

describe('findScriptRuleFailures', () => {
  it.each([
    [75, []],
    [38, []],
    [37, ['too_short']],
    [112, []],
    [113, ['too_long']],
  ])('judges %i words for 30 seconds as %j', (count, expected) => {
    expect(codes(words(count), { durationSeconds: 30 })).toEqual(expected);
  });

  it('does not judge length when none was requested', () => {
    expect(codes(words(2))).toEqual([]);
  });

  it('finds empty and banned text', () => {
    expect(codes('  \n')).toEqual(['empty']);
    expect(codes('A Game Changer for')).toEqual(['banned_wording']);
  });
});

describe('findScriptAnswerFailures', () => {
  const answers = {
    isAboutTopic: true,
    isCallToActionIncluded: null,
    isRightProduct: null,
    unsupportedClaims: [],
  };

  it('treats a question that does not apply as no failure', () => {
    expect(findScriptAnswerFailures('Script', answers)).toEqual([]);
  });

  it('reports each failed answer and only quotes that are in the script', () => {
    expect(
      findScriptAnswerFailures('It lasts 40 hours.', {
        isAboutTopic: false,
        isCallToActionIncluded: false,
        isRightProduct: false,
        unsupportedClaims: ['lasts 40 hours', 'made up by the checker'],
      }).map(({ code }) => code),
    ).toEqual([
      'off_topic',
      'wrong_product',
      'missing_call_to_action',
      'unsupported_claim',
    ]);
  });
});

describe('countSpokenWords', () => {
  it.each([
    [
      'labelled beats with a title and a caption',
      `TITLE:
Five words nobody says aloud

[0:00 - 0:04]
ON-SCREEN: Tea. Hot. Fast.
SPOKEN: Your tea is cold.

**[0:04 - 0:09]**
ON-SCREEN: Try it
HOST 1: [whispers] Ours stays hot.

CAPTION:
Hot tea all day
#tea #hot`,
      7,
    ],
    [
      'speech without labels under each time',
      `[0:00 - 0:05]
[ON-SCREEN: Cold tea | 5 minutes]
Your tea is cold.
[0:05 - 0:09]
On-screen text: Try it
Ours stays hot.`,
      7,
    ],
    [
      'speech first, then the beats',
      `SPOKEN SCRIPT

Your tea is cold.

ON-SCREEN BEATS

0:00-0:03
Visual: A cup on a desk.
Text: COLD TEA`,
      4,
    ],
    ['plain speech', 'Your tea is cold. Ours stays hot.', 7],
  ])('counts only the speech in %s', (_name, script, expected) => {
    expect(countSpokenWords(script)).toBe(expected);
  });
});
