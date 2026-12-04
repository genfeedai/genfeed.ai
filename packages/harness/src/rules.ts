import type {
  ContentHarnessContribution,
  HarnessRuleMark,
  HarnessRuleSubject,
} from './types';

/**
 * The order of authority, stated once above the rules of every brief. The
 * request and the brand sit above the platform defaults for style; only a
 * restriction is out of reach of both.
 */
export const RULE_AUTHORITY_DIRECTIVE =
  "Rules are read in levels, most specific first: the request, the brand's saved rules and approved voice, then Genfeed's defaults. For style, the more specific level wins and the default it covers is left out. Restrictions (security, legal and the limits a platform enforces) always apply.";

const LENGTH_WORDS =
  /\b(\d+|short|long|brief|concise|words?|characters?|chars?|lines?|sentences?|length)\b/i;

/** Lines that list phrases to avoid say nothing about how the brand handles a subject. */
const NON_RULE_PREFIXES = [/^do not sound like:/i, /^avoid phrase:/i];

const CAPTION_WORDS = /\b(caption|description)s?\b/i;
const EMOJI_WORDS = /emoji|emoticon/i;
const HASHTAG_WORDS = /hashtag|#[a-z0-9_]+/i;
const LINK_WORDS = /\blinks?\b|\burls?\b/i;

const SUBJECT_TESTS: Record<HarnessRuleSubject, (line: string) => boolean> = {
  'caption-length': (line) =>
    CAPTION_WORDS.test(line) && LENGTH_WORDS.test(line),
  emoji: (line) => EMOJI_WORDS.test(line),
  hashtags: (line) => HASHTAG_WORDS.test(line),
  links: (line) => LINK_WORDS.test(line),
};

/** Whether a brand or profile rule says something about `subject`. */
export function ruleCoversSubject(
  line: string,
  subject: HarnessRuleSubject,
): boolean {
  const text = line.trim();
  if (NON_RULE_PREFIXES.some((prefix) => prefix.test(text))) {
    return false;
  }
  return SUBJECT_TESTS[subject](text);
}

/** Every rule line of a contribution, whatever list it sits in. */
export function contributionRuleLines(
  contribution: ContentHarnessContribution | undefined,
): string[] {
  return [
    ...(contribution?.styleDirectives ?? []),
    ...(contribution?.systemDirectives ?? []),
    ...(contribution?.guardrails ?? []),
  ];
}

/** A pack's contribution with its restrictions and subject-bearing defaults marked. */
export function withRuleMarks(
  contribution: ContentHarnessContribution,
  marks: readonly HarnessRuleMark[],
): ContentHarnessContribution {
  return { ...contribution, ruleMarks: [...marks] };
}

/**
 * Leaves out the pack's style defaults that a more specific level already
 * covers. A restriction is never left out, whatever the brand says.
 */
export function dropCoveredDefaults(
  contribution: ContentHarnessContribution,
  authorityLines: readonly string[],
): ContentHarnessContribution {
  const marks = contribution.ruleMarks ?? [];
  const covered = new Set(
    marks
      .filter(
        (mark) =>
          mark.kind === 'style' &&
          mark.subject !== undefined &&
          authorityLines.some((line) =>
            ruleCoversSubject(line, mark.subject as HarnessRuleSubject),
          ),
      )
      .map((mark) => mark.text.trim()),
  );
  if (covered.size === 0) {
    return contribution;
  }
  const keep = (lines: string[] | undefined) =>
    lines?.filter((line) => !covered.has(line.trim()));
  return {
    ...contribution,
    evaluationCriteria: keep(contribution.evaluationCriteria),
    guardrails: keep(contribution.guardrails),
    styleDirectives: keep(contribution.styleDirectives),
    systemDirectives: keep(contribution.systemDirectives),
  };
}
