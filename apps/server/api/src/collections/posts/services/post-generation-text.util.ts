import { replaceMarkup } from '@api/shared/utils/string/strip-markup.util';
import type { AccountPublishingContext } from '@genfeedai/contracts/interfaces';
import { cleanYouTubeLinksInText } from '@helpers/utm/youtube-url.helper';
import { parseTweet } from 'twitter-text';

const LEADING_JSON_FENCE_PATTERN = /^```json\s*/i;
const LEADING_CODE_FENCE_PATTERN = /^```\s*/i;
const TRAILING_CODE_FENCE_PATTERN = /\s*```$/i;
const PARAGRAPH_BREAK_PATTERN = /\n\n+/;
const WHITESPACE_RUNS_PATTERN = /\s+/g;
const TYPOGRAPHIC_APOSTROPHE = /[\u2018\u2019\u02bc]/g;

function stripHtmlTags(html: string): string {
  return replaceMarkup(html, '');
}

export function isValidPostLength(
  postHtml: string,
  maxLength: number,
  usesWeightedCharacters: boolean,
): boolean {
  const textOnly = stripHtmlTags(postHtml);
  const length = usesWeightedCharacters
    ? parseTweet(textOnly).weightedLength
    : textOnly.length;

  return textOnly.length > 0 && length <= maxLength;
}

/**
 * The model talking to the user instead of writing the post: a refusal, a
 * request for more information, or a lead-in such as "Here is your post".
 * Anchored to the start of the reply and kept narrow, so a post that opens
 * with "I can't help but..." or "Here's the thing" is left alone.
 */
const ASSISTANT_REPLY_OPENINGS = [
  "i(?:'m| am) (?:sorry,? but|unable|not able)",
  "i (?:cannot|can't|can not|couldn't|could not) (?:write|create|generate|produce|provide|assist|comply|fulfil)",
  'i (?:need|would need) (?:more|some more|additional|further|a bit more)\\b',
  "i (?:don't|do not) have (?:enough|access|any|the) (?:information|details|context|brand|data|access|specifics|offering)",
  "unfortunately, (?:i (?:cannot|can't|can not|am unable|am not able) (?:to )?(?:write|create|generate|produce|provide|assist|comply|fulfil)|there is no |there isn't |the (?:brand|profile|context|offering)(?: profile| context)? (?:is|has|does|doesn't))",
  '(?:could|can) you (?:please )?(?:provide|share|tell|clarify|give) (?:me|more|what (?:the )?(?:brand|business|company|offering)|the (?:brand|business|company|offering)|details|information)\\b',
  'please (?:provide|share|tell me|clarify) (?:more |some |additional |the |any |further )?(?:information|details|context|specifics|brand|offering)',
  'as an ai\\b',
  "(?:sure|certainly|absolutely|of course)[,!.:]? (?:here|i'll|i will|i can|let me)",
  "here(?:'s| is) (?:your|an?|the) (?:\\w+ ){0,2}(?:post|draft|tweet|caption)\\b",
];
const ASSISTANT_REPLY_PATTERN = new RegExp(
  `^(?:${ASSISTANT_REPLY_OPENINGS.join('|')})`,
  'i',
);

/**
 * True when a draft is not a usable post: shorter than `minCharacters` (after
 * markup is removed) or a reply addressed to the user. A real post is never
 * rejected by the pattern alone, so `minCharacters` stays opt-in per caller.
 */
export function isUnusableDraftText(
  postHtml: string,
  minCharacters = 0,
): boolean {
  const text = stripHtmlTags(postHtml).replace(WHITESPACE_RUNS_PATTERN, ' ');
  const trimmed = text.trim();
  return (
    trimmed.length < minCharacters ||
    ASSISTANT_REPLY_PATTERN.test(trimmed.replace(TYPOGRAPHIC_APOSTROPHE, "'"))
  );
}

/**
 * Parse model output without collapsing invalid positions. Thread generation
 * uses this so a rejected middle reply cannot shift later replies to the wrong
 * child post.
 */
export function parsePostGenerationSlots(
  content: string,
  maxCount: number,
  context?: Pick<AccountPublishingContext, 'constraints'>,
): Array<string | null> {
  const { cleanPost, isValid } = createPostGenerationParser(context);
  const candidates = extractPostGenerationCandidates(
    content,
    cleanPost,
    isValid,
  );

  return candidates.slice(0, maxCount).map((candidate) => {
    if (typeof candidate !== 'string') {
      return null;
    }

    const post = cleanPost(candidate);
    return post.length > 0 && isValid(post) ? post : null;
  });
}

/**
 * A numbering prefix such as `2.`, `3)`, `Tweet 4:` or `1/`. The delimiter must
 * be followed by whitespace, so a post that opens with a figure ("2.5 million
 * readers", "3-step checklist", "5:30am") keeps its first word.
 */
const POST_NUMBER_PREFIX = /^[-*\s]*(?:tweet|post)?\s*\d+[:.)/-]\s+/i;
const POST_NUMBER_MARKER = /^[-*\s]*(?:tweet|post)?\s*(\d+)[:.)/-]\s+\S/i;

function createPostGenerationParser(
  context?: Pick<AccountPublishingContext, 'constraints'>,
) {
  const maxLength =
    context?.constraints.maxWeightedCharacters ??
    context?.constraints.maxCharacters ??
    560;
  const usesWeightedCharacters =
    context?.constraints.usesWeightedCharacters ?? false;
  const cleanPost = (post: string) =>
    cleanYouTubeLinksInText(post.replace(POST_NUMBER_PREFIX, '').trim());
  const isValid = (post: string) =>
    isValidPostLength(post, maxLength, usesWeightedCharacters);

  return { cleanPost, isValid };
}

function extractPostGenerationCandidates(
  content: string,
  cleanPost: (post: string) => string,
  isValid: (post: string) => boolean,
): unknown[] {
  try {
    const trimmedContent = content
      .trim()
      .replace(LEADING_JSON_FENCE_PATTERN, '')
      .replace(LEADING_CODE_FENCE_PATTERN, '')
      .replace(TRAILING_CODE_FENCE_PATTERN, '')
      .trim();

    const parsed = JSON.parse(trimmedContent);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    if (content.includes('---')) {
      const separatedCandidates = removeStructuralSeparators(
        content.split('---'),
        cleanPost,
      );
      if (
        separatedCandidates.some((post) => {
          const cleaned = cleanPost(post);
          return isValid(cleaned);
        })
      ) {
        return separatedCandidates;
      }
    }

    const numberedCandidates = splitNumberedPosts(content);
    if (numberedCandidates) {
      return numberedCandidates;
    }

    const lineCandidates = removeStructuralSeparators(
      content.split('\n'),
      cleanPost,
    );
    const hasValidLine = lineCandidates.some((post) => {
      const cleaned = cleanPost(post);
      return isValid(cleaned);
    });

    return hasValidLine
      ? lineCandidates
      : removeStructuralSeparators(
          content.split(PARAGRAPH_BREAK_PATTERN),
          cleanPost,
        );
  }

  return [];
}

/**
 * Posts numbered 1, 2, 3… keep their own line breaks, and any lead-in before
 * the first number ("Here is your thread:") is dropped. Returns null unless the
 * markers count up from 1, so a list inside one post is not read as a thread.
 */
function splitNumberedPosts(content: string): string[] | null {
  const posts: string[][] = [];
  for (const line of content.split('\n')) {
    const marker = POST_NUMBER_MARKER.exec(line);
    if (marker && Number(marker[1]) === posts.length + 1) {
      posts.push([line]);
    } else if (posts.length > 0) {
      posts[posts.length - 1]?.push(line);
    }
  }
  if (posts.length < 2) {
    return null;
  }
  return posts.map((lines) => lines.join('\n').trim());
}

function removeStructuralSeparators(
  candidates: string[],
  cleanPost: (post: string) => string,
): string[] {
  return candidates.filter((post) => cleanPost(post).length > 0);
}

export function extractPostGenerationLabel(
  postText: string,
  maxLength = 50,
): string {
  if (!postText || postText.trim().length === 0) {
    return '';
  }

  const normalized = replaceMarkup(postText, ' ')
    .trim()
    .replace(WHITESPACE_RUNS_PATTERN, ' ');

  if (normalized.length <= maxLength) {
    return normalized;
  }

  const truncated = normalized.substring(0, maxLength);
  const lastSpace = truncated.lastIndexOf(' ');

  if (lastSpace > maxLength * 0.7) {
    return `${truncated.substring(0, lastSpace)}...`;
  }

  return `${truncated}...`;
}
