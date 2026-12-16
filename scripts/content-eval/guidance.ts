import type { FixtureRow } from './contracts';

/**
 * The fixture's own rules: what every guided arm is told, and what the pairwise
 * judge holds both responses to.
 */
export function guidanceRules(row: FixtureRow): string[] {
  const { brief, platform } = row.input;
  return [
    brief.guidance,
    platform ? `Platform: ${platform}.` : null,
    brief.minCharacters
      ? `Write at least ${brief.minCharacters} characters.`
      : null,
    brief.maxCharacters
      ? `Stay under ${brief.maxCharacters} characters.`
      : null,
    brief.bannedPhrases.length > 0
      ? `Never use: ${brief.bannedPhrases.join('; ')}.`
      : null,
    brief.isCtaRequired ? 'End with a clear call to action.' : null,
  ].filter((rule): rule is string => Boolean(rule));
}
