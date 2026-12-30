import { LESSON_WINDOW_MS } from '@api/collections/harness-profiles/utils/refusal-lessons.util';
import { ReviewRejectionReason } from '@genfeedai/contracts';
import type { IHarnessAvoidFeedbackEntry } from '@genfeedai/contracts/interfaces';

/** Refusals for one reason before a better rule is worth suggesting. */
const MIN_REFUSALS_FOR_REWRITE = 3;

/** Reasons a written rule can answer. `Other` counts only with a note. */
const TEXT_REASONS: readonly ReviewRejectionReason[] = [
  ReviewRejectionReason.OFF_VOICE,
  ReviewRejectionReason.WEAK_IDEA,
  ReviewRejectionReason.WRONG_FACTS,
  ReviewRejectionReason.OTHER,
];

export interface RefusalPattern {
  rejectionReason: ReviewRejectionReason;
  /** The refusals behind the pattern, newest first. */
  entries: IHarnessAvoidFeedbackEntry[];
}

/**
 * The reason people refused drafts for at least three times within the lesson
 * window, leaving out refusals a suggestion already answered. When several
 * reasons qualify, the one refused most recently wins.
 */
export function findRefusalPattern(
  entries: readonly IHarnessAvoidFeedbackEntry[] | undefined,
  handledSources: readonly string[],
  now: number = Date.now(),
): RefusalPattern | null {
  const handled = new Set(handledSources);
  const open = (entries ?? [])
    .filter(
      (entry) =>
        !handled.has(entry.source) &&
        now - Date.parse(entry.addedAt) <= LESSON_WINDOW_MS,
    )
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt));

  const patterns = TEXT_REASONS.flatMap((rejectionReason) => {
    const matching = open.filter(
      (entry) =>
        entry.rejectionReason === rejectionReason &&
        (rejectionReason !== ReviewRejectionReason.OTHER ||
          Boolean(entry.reason?.trim())),
    );
    return matching.length >= MIN_REFUSALS_FOR_REWRITE
      ? [{ entries: matching, rejectionReason }]
      : [];
  });

  return (
    patterns.sort((a, b) =>
      b.entries[0].addedAt.localeCompare(a.entries[0].addedAt),
    )[0] ?? null
  );
}
