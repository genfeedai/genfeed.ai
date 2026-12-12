import type {
  McpCard,
  McpCardAction,
  McpCardView,
  McpReleaseReviewReplay,
  McpReviewReleaseAction,
} from '@mcp/shared/interfaces/mcp-app.interface';
import type { ReleaseReviewOutcome } from '@mcp/shared/interfaces/mcp-release-review.interface';
import { record, text } from '@mcp/ui/card-urls';

/** The result `_meta` key that carries the reviewed call to the card (#13003). */
export const RELEASE_REVIEW_META_KEY = 'genfeed/releaseReview';

/** The argument the card sends the fingerprints of what it showed in. */
export const RELEASE_REVIEW_DIGESTS_ARGUMENT = 'reviewDigests';

/** Card statuses of a release under review, each with its own look. */
export const RELEASE_REVIEW_STATUS = {
  changed: 'review_changed',
  changes_requested: 'changes_requested',
  failed: 'failed',
  pending: 'review_pending',
  rejected: 'review_rejected',
  scheduled: 'review_scheduled',
  scheduling: 'review_scheduling',
} as const;

/** Outcomes that end a release's review; a failed one can be tried again. */
const SETTLED_OUTCOMES: ReadonlySet<ReleaseReviewOutcome> = new Set([
  'changed',
  'changes_requested',
  'rejected',
  'scheduled',
  'scheduling',
]);

const DIGEST_PATTERN = /^[a-f0-9]{64}$/;

/** "post 2 (Instagram)", or "this post" for a call of one release. */
export function releaseReviewSubject(
  indexes: readonly number[],
  total: number,
): string {
  if (total === 1) return 'this post';
  if (indexes.length === 1) return `post ${indexes[0] + 1} of ${total}`;
  if (indexes.length === total) return `all ${total} posts`;
  return `posts ${indexes.map((index) => index + 1).join(', ')} of ${total}`;
}

/**
 * The message Request changes and Reject send as the person. Fixed text and
 * positions only: never post text, which the person did not write here.
 */
export function releaseReviewPrompt(
  decision: 'changes' | 'reject',
  subject: string,
): string {
  return decision === 'changes'
    ? `I reviewed ${subject} on the card and want changes before anything is scheduled. Keep it unscheduled and ask me what to change.`
    : `I rejected ${subject} on the review card. Do not schedule it.`;
}

/** Approve & schedule, Request changes and Reject for some releases, or all. */
export function releaseReviewActions(
  indexes: readonly number[] | undefined,
  total: number,
  approveLabel: string,
): McpReviewReleaseAction[] {
  const subject = releaseReviewSubject(
    indexes ?? Array.from({ length: total }, (_, index) => index),
    total,
  );
  const scope = indexes ? { indexes: [...indexes] } : {};
  return [
    {
      decision: 'approve',
      kind: 'review_release',
      label: approveLabel,
      ...scope,
    },
    {
      decision: 'changes',
      kind: 'review_release',
      label: 'Request changes',
      prompt: releaseReviewPrompt('changes', subject),
      ...scope,
    },
    {
      decision: 'reject',
      kind: 'review_release',
      label: 'Reject',
      prompt: releaseReviewPrompt('reject', subject),
      ...scope,
    },
  ];
}

/** The reviewed call from a result's `_meta`, or nothing when it is not whole. */
export function readReleaseReviewReplay(
  meta: unknown,
): McpReleaseReviewReplay | undefined {
  const value = record(record(meta)[RELEASE_REVIEW_META_KEY]);
  const name = text(value.name);
  const input = record(value.input);
  const digests = Array.isArray(value.digests) ? value.digests : [];
  const releases = Array.isArray(input.releases)
    ? input.releases
    : input.release === undefined
      ? []
      : [input.release];
  if (
    !name ||
    releases.length === 0 ||
    digests.length !== releases.length ||
    !digests.every(
      (digest) => typeof digest === 'string' && DIGEST_PATTERN.test(digest),
    )
  ) {
    return undefined;
  }
  const action = text(value.action);
  return {
    digests: digests as string[],
    input,
    name,
    ...(action ? { action } : {}),
  };
}

/**
 * The call Approve & schedule makes: the reviewed call itself, confirmed, or
 * the part of a batch the person approved. A part never reuses the batch's
 * idempotency key, whose positions would not line up.
 */
export function releaseReviewCall(
  replay: McpReleaseReviewReplay,
  indexes: readonly number[],
  organization?: string,
): { arguments: Record<string, unknown>; name: string } {
  const { idempotencyKey, release, releases, ...rest } = replay.input;
  const all: unknown[] = Array.isArray(releases) ? releases : [release];
  const isWhole =
    indexes.length === all.length &&
    indexes.every((index, position) => index === position);
  const input: Record<string, unknown> = isWhole
    ? { ...replay.input }
    : indexes.length === 1
      ? { ...rest, release: all[indexes[0]] }
      : { ...rest, releases: indexes.map((index) => all[index]) };
  input.confirmed = true;
  input[RELEASE_REVIEW_DIGESTS_ARGUMENT] = indexes.map(
    (index) => replay.digests[index],
  );
  return {
    arguments: {
      ...(replay.action ? { action: replay.action, input } : input),
      ...(organization ? { organization } : {}),
    },
    name: replay.name,
  };
}

/** What became of each release a card approval sent, by its position in the review. */
export function readReleaseReviewOutcome(
  result: unknown,
  indexes: readonly number[],
): Record<number, ReleaseReviewOutcome> {
  const data = record(result);
  const content = record(data.structuredContent);
  const fill = (outcome: ReleaseReviewOutcome) =>
    Object.fromEntries(indexes.map((index) => [index, outcome]));
  if (data.isError === true) {
    return fill(
      text(content.code) === 'confirmation_required' ? 'changed' : 'failed',
    );
  }
  const payload = record(content.data);
  if (!Array.isArray(payload.created)) return fill('scheduled');
  const outcome: Record<number, ReleaseReviewOutcome> = fill('failed');
  for (const item of payload.created) {
    const position = record(item).index;
    const index = typeof position === 'number' ? indexes[position] : undefined;
    if (index !== undefined) outcome[index] = 'scheduled';
  }
  return outcome;
}

/** The releases of a review that still wait for an answer, in order. */
export function openReleaseIndexes(
  total: number,
  outcomes: Readonly<Record<number, ReleaseReviewOutcome>>,
): number[] {
  return Array.from({ length: total }, (_, index) => index).filter(
    (index) => !SETTLED_OUTCOMES.has(outcomes[index] as ReleaseReviewOutcome),
  );
}

function isReviewAction(
  action: McpCardAction,
): action is McpReviewReleaseAction {
  return action.kind === 'review_release';
}

const SETTLED_LABELS: [ReleaseReviewOutcome, string][] = [
  ['scheduled', 'scheduled'],
  ['scheduling', 'scheduling'],
  ['changes_requested', 'sent back for changes'],
  ['rejected', 'rejected'],
  ['changed', 'changed since review, not scheduled'],
];

/** "2 scheduled · 1 rejected"; without counts when no post could be shown. */
function settledSummary(
  outcomes: Readonly<Record<number, ReleaseReviewOutcome>>,
  isCounted: boolean,
): string {
  const counts = new Map<ReleaseReviewOutcome, number>();
  for (const outcome of Object.values(outcomes)) {
    counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
  }
  const parts = SETTLED_LABELS.flatMap(([key, label]) =>
    counts.get(key) ? [isCounted ? `${counts.get(key)} ${label}` : label] : [],
  ).join(' · ');
  return `${parts.charAt(0).toUpperCase()}${parts.slice(1)}.`;
}

/**
 * How many releases a review card covers: one per release its post cards
 * show, or one answer for the whole call when no post could be shown.
 */
export function releaseReviewTotal(view: McpCardView): number {
  const shown = new Set(
    view.cards.flatMap((item) =>
      item.releaseIndex === undefined ? [] : [item.releaseIndex],
    ),
  ).size;
  return Math.max(1, shown);
}

/**
 * The review view after the person answered some of it on the card: each
 * answered release shows what became of it (the receipt), and the closing
 * card offers only what is still open.
 */
export function withReleaseReviews(
  view: McpCardView,
  outcomes: Readonly<Record<number, ReleaseReviewOutcome>>,
): McpCardView {
  if (Object.keys(outcomes).length === 0) return view;
  const summary = view.cards.find(
    (item) =>
      item.kind === 'summary' && item.actions?.some(isReviewAction) === true,
  );
  const total = releaseReviewTotal(view);
  const isCounted = view.cards.some((item) => item.releaseIndex !== undefined);
  const open = openReleaseIndexes(total, outcomes);
  const settled = new Set(Object.values(outcomes));
  const cards = view.cards.map((item): McpCard => {
    if (item === summary) {
      if (open.length === 0) {
        return {
          ...item,
          actions: [],
          description: settledSummary(outcomes, isCounted),
          status:
            settled.size === 1
              ? RELEASE_REVIEW_STATUS[[...settled][0] as ReleaseReviewOutcome]
              : '',
        };
      }
      return {
        ...item,
        actions: releaseReviewActions(
          open,
          total,
          open.length === 1
            ? 'Approve & schedule'
            : `Approve & schedule remaining ${open.length}`,
        ),
      };
    }
    const index = item.releaseIndex;
    const outcome = index === undefined ? undefined : outcomes[index];
    if (!outcome) return item;
    const actions = (item.actions ?? []).filter(isReviewAction);
    return {
      ...item,
      // A failed release keeps its approve button to try again: the call is
      // keyed on the reviewed content, so a retry never schedules it twice.
      actions:
        outcome === 'failed' && actions.length
          ? actions
              .filter((action) => action.decision === 'approve')
              .map((action) => ({ ...action, label: 'Try again' }))
          : [],
      status: RELEASE_REVIEW_STATUS[outcome],
    };
  });
  return { ...view, cards };
}
