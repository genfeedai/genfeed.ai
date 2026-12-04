import { findArticleProcessNote } from '@api/collections/articles/utils/article-reader-copy.util';
import { isValidPostLength } from '@api/collections/posts/services/post-generation-text.util';
import { CredentialPlatform } from '@genfeedai/contracts';
import { getChannelHashtagLimit } from '@genfeedai/contracts/api-types/contracts/channel-hashtags.contract';
import { getPlatformPreviewLimit } from '@genfeedai/contracts/constants';
import type {
  BrandPolicyRule,
  IBrandPolicyViolation,
} from '@genfeedai/contracts/interfaces';

/** Changes whenever a rule is added to or removed from the check. */
export const BRAND_COPY_CHECK_VERSION = 'copy-check-1';

const TRAILING_PERIOD_PATTERN = /\.$/u;
const HASHTAG_PATTERN = /(?:^|\s)#[\p{L}\p{N}_]+/gu;

/** The brief lines that carry a brand's own banned wording, and the rule each breaks. */
const BRIEF_RULE_LINES: ReadonlyArray<{
  prefix: string;
  rule: BrandPolicyRule;
}> = [
  { prefix: 'Never write: ', rule: 'banned_phrase' },
  { prefix: 'Avoid phrase: ', rule: 'banned_phrase' },
  { prefix: 'Never claim: ', rule: 'banned_claim' },
  { prefix: 'Do not discuss: ', rule: 'banned_topic' },
];

interface BrandCopyViolation extends IBrandPolicyViolation {
  /** The text of the rule that was broken, so the agent can fix the copy. */
  ruleText: string;
  /** The words in the copy that break it. */
  offendingText: string;
}

export interface BrandCopyCheck {
  status: 'passed' | 'needs_review';
  ruleSetVersion: string;
  /** Every rule that was run, whether or not the copy broke it. */
  checkedRules: string[];
  violations: BrandCopyViolation[];
}

export interface BrandCopyCheckInput {
  contentType: 'article' | 'post';
  /** The brief's guardrail lines, which hold the brand's banned wording. */
  guardrails: readonly string[];
  platform?: string;
  text: string;
}

function includesPhrase(text: string, phrase: string): boolean {
  return text.toLowerCase().includes(phrase.toLowerCase());
}

function bannedWording(
  guardrails: readonly string[],
): Array<{ line: string; phrase: string; rule: BrandPolicyRule }> {
  const found: Array<{ line: string; phrase: string; rule: BrandPolicyRule }> =
    [];
  for (const line of guardrails) {
    const entry = BRIEF_RULE_LINES.find((candidate) =>
      line.startsWith(candidate.prefix),
    );
    if (!entry) continue;
    const phrase = line
      .slice(entry.prefix.length)
      .trim()
      .replace(TRAILING_PERIOD_PATTERN, '')
      .trim();
    if (phrase) found.push({ line, phrase, rule: entry.rule });
  }
  return found;
}

function checkChannelLimits(
  input: BrandCopyCheckInput,
  checked: Set<string>,
): BrandCopyViolation[] {
  const platform = input.platform?.trim().toLowerCase();
  if (!platform || input.contentType !== 'post') return [];
  const violations: BrandCopyViolation[] = [];

  const limit = getPlatformPreviewLimit(platform);
  const maxCharacters = limit?.captionMaxLength;
  if (maxCharacters !== undefined) {
    checked.add('channel_length');
    const usesWeightedCharacters = platform === CredentialPlatform.TWITTER;
    if (!isValidPostLength(input.text, maxCharacters, usesWeightedCharacters)) {
      violations.push({
        detail: `The text is over the ${maxCharacters} character limit of ${platform}.`,
        offendingText: `${input.text.length} characters`,
        rule: 'guardrail',
        ruleText: `Stay within ${maxCharacters} characters.`,
      });
    }
  }

  const maxHashtags = getChannelHashtagLimit(platform);
  if (maxHashtags !== undefined) {
    checked.add('channel_hashtags');
    const hashtags = (input.text.match(HASHTAG_PATTERN) ?? []).map((tag) =>
      tag.trim(),
    );
    if (hashtags.length > maxHashtags) {
      violations.push({
        detail: `The text has ${hashtags.length} hashtags; ${platform} allows at most ${maxHashtags}.`,
        offendingText: hashtags.slice(maxHashtags).join(' '),
        rule: 'guardrail',
        ruleText: `Use at most ${maxHashtags} hashtags.`,
      });
    }
  }
  return violations;
}

/**
 * The deterministic part of a brand's rules, run on copy an agent wrote itself:
 * the brand's banned phrases, claims and topics, the channel's character and
 * hashtag limits, and, for an article, the reader-copy rule. Rules that need
 * judgement (tone, emoji use, voice) are not checked here and are not listed
 * in `checkedRules`.
 */
export function checkBrandCopy(input: BrandCopyCheckInput): BrandCopyCheck {
  const checked = new Set<string>(['banned_wording']);
  const violations: BrandCopyViolation[] = [];

  for (const { line, phrase, rule } of bannedWording(input.guardrails)) {
    if (!includesPhrase(input.text, phrase)) continue;
    violations.push({
      detail: `Contains "${phrase}", which the brand's rules ban.`.slice(
        0,
        500,
      ),
      offendingText: phrase,
      rule,
      ruleText: line,
    });
  }

  violations.push(...checkChannelLimits(input, checked));

  if (input.contentType === 'article') {
    checked.add('reader_copy');
    const note = findArticleProcessNote(input.text);
    if (note) {
      violations.push({
        detail: `The article carries drafting notes: ${note}.`,
        offendingText: note,
        rule: 'guardrail',
        ruleText:
          'A published article contains reader copy and nothing else: no verification notes, TODO slots or video stubs.',
      });
    }
  }

  return {
    checkedRules: [...checked],
    ruleSetVersion: BRAND_COPY_CHECK_VERSION,
    status: violations.length > 0 ? 'needs_review' : 'passed',
    violations,
  };
}
