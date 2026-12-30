import { ReviewRejectionReason } from '@genfeedai/contracts';
import type { IHarnessAvoidFeedbackEntry } from '@genfeedai/contracts/interfaces';

/** A refusal stops shaping drafts after this long, so an old mood fades. */
export const LESSON_WINDOW_MS = 45 * 24 * 60 * 60 * 1000;
/** One refusal is an opinion on one draft; the same reason twice is a pattern. */
const MIN_REFUSALS_FOR_PATTERN = 2;
/** Refused ideas and reviewer notes quoted at most, newest first. */
const MAX_QUOTED = 3;
const MAX_QUOTE_LENGTH = 120;

/** What a repeated refusal reason asks of the next draft's text. */
const TEXT_PATTERNS = [
  {
    directive:
      'did not sound like the brand. Follow the voice and the good examples more closely.',
    reason: ReviewRejectionReason.OFF_VOICE,
  },
  {
    directive:
      'had a weak idea. Choose a more specific angle with a clear point.',
    reason: ReviewRejectionReason.WEAK_IDEA,
  },
  {
    directive:
      'had wrong facts. State only facts found in the supplied sources.',
    reason: ReviewRejectionReason.WRONG_FACTS,
  },
] as const;

const WEAK_VISUAL_DIRECTION =
  'Show one concrete subject that carries the point, not a generic scene.';

export interface RefusalLessons {
  /** Refusals that shaped the directives below. */
  refusalCount: number;
  styleDirectives: string[];
  visualDirections: string[];
}

function quote(text: string): string {
  const firstLine =
    text
      .replace(/<[^<>]*>/g, '\n')
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean) ?? '';
  return firstLine.length > MAX_QUOTE_LENGTH
    ? `"${firstLine.slice(0, MAX_QUOTE_LENGTH - 1).trimEnd()}…"`
    : `"${firstLine}"`;
}

/**
 * What the brand's recent refusals ask of the next draft.
 *
 * It is derived on every generation and never saved in the profile, so the
 * brand's own rules stay as people wrote them. The limits keep one refusal
 * from taking over the voice: a reason counts once it was given twice, only
 * the newest few ideas and notes are quoted, and all of it expires.
 */
export function resolveRefusalLessons(
  entries: readonly IHarnessAvoidFeedbackEntry[] | undefined,
  now: number = Date.now(),
): RefusalLessons {
  const recent = (entries ?? [])
    .filter(
      (entry) =>
        entry.rejectionReason &&
        now - Date.parse(entry.addedAt) <= LESSON_WINDOW_MS,
    )
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  const withReason = (reason: ReviewRejectionReason) =>
    recent.filter((entry) => entry.rejectionReason === reason);

  const used = new Set<IHarnessAvoidFeedbackEntry>();
  /** The refusals for one reason, once there are enough to call it a pattern. */
  const takePattern = (reason: ReviewRejectionReason) => {
    const refusals = withReason(reason);
    if (refusals.length < MIN_REFUSALS_FOR_PATTERN) {
      return [];
    }
    for (const entry of refusals) used.add(entry);
    return refusals;
  };

  const styleDirectives = TEXT_PATTERNS.flatMap(({ directive, reason }) => {
    const refusals = takePattern(reason);
    return refusals.length > 0
      ? [
          `${refusals.length} recent drafts were refused because they ${directive}`,
        ]
      : [];
  });

  const ideas = withReason(ReviewRejectionReason.WEAK_IDEA).slice(
    0,
    MAX_QUOTED,
  );
  if (ideas.length > 0) {
    for (const entry of ideas) used.add(entry);
    styleDirectives.push(
      `Do not pitch these refused ideas again unless the request asks for them: ${ideas.map((entry) => quote(entry.content)).join(', ')}.`,
    );
  }

  const notes = withReason(ReviewRejectionReason.OTHER)
    .filter((entry) => entry.reason?.trim())
    .slice(0, MAX_QUOTED);
  if (notes.length > 0) {
    for (const entry of notes) used.add(entry);
    styleDirectives.push(
      `Reviewer notes on refused drafts. Avoid the same problem where it applies; every other brand rule comes first: ${notes.map((entry) => quote(entry.reason ?? '')).join(', ')}.`,
    );
  }

  const visualDirections =
    takePattern(ReviewRejectionReason.WEAK_VISUAL).length > 0
      ? [WEAK_VISUAL_DIRECTION]
      : [];

  return { refusalCount: used.size, styleDirectives, visualDirections };
}
