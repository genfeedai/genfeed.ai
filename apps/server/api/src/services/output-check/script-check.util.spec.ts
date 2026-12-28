import {
  findScriptAnswerFailures,
  findScriptRuleFailures,
} from '@api/services/output-check/script-check.util';
import { describe, expect, it } from 'vitest';

const words = (count: number) => Array(count).fill('word').join(' ');
const codes = (
  content: string,
  request: { durationSeconds?: number } = {},
  isCutOff = false,
) =>
  findScriptRuleFailures({ content, isCutOff }, { topic: 't', ...request }, [
    'Never write: game changer.',
  ]).map(({ code }) => code);

describe('findScriptRuleFailures', () => {
  it.each([
    [75, []],
    [30, []],
    [29, ['too_short']],
    [150, []],
    [151, ['too_long']],
  ])('judges %i words for 30 seconds as %j', (count, expected) => {
    expect(codes(words(count), { durationSeconds: 30 })).toEqual(expected);
  });

  it('does not judge length when none was requested', () => {
    expect(codes(words(2))).toEqual([]);
  });

  it('finds empty, cut-off and banned text', () => {
    expect(codes('  \n')).toEqual(['empty']);
    expect(codes('A Game Changer for', {}, true)).toEqual([
      'cut_off',
      'banned_wording',
    ]);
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
