import type { IReleasePolicyHold } from '@genfeedai/contracts/interfaces';
import type {
  McpCard,
  McpCardFact,
  McpCardIssue,
  McpCardView,
} from '@mcp/shared/interfaces/mcp-app.interface';
import type {
  ReleaseReviewPost,
  ReleaseReviewSnapshot,
  ReleaseReviewViewOptions,
} from '@mcp/shared/interfaces/mcp-release-review.interface';
import { releasePostCard } from '@mcp/ui/card-data';
import {
  channelLabel,
  fact,
  record,
  rows,
  text,
  words,
} from '@mcp/ui/card-fields';
import {
  RELEASE_REVIEW_STATUS,
  releaseReviewActions,
} from '@mcp/ui/card-release-review';

const SETTINGS_SHOWN = 8;
const LEADING_AT_PATTERN = /^@/;
const CAMEL_CASE_PATTERN = /([a-z0-9])([A-Z])/g;

/** "Dec 24, 2026, 9:00 AM (Europe/Paris)", in the time zone the post goes out in. */
function localTime(value: string | null, timezone: string | null): string {
  if (!value) return '';
  const time = Date.parse(value);
  if (Number.isNaN(time)) return value;
  try {
    const shown = new Intl.DateTimeFormat('en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(time);
    return timezone ? `${shown} (${timezone})` : `${shown} (UTC)`;
  } catch {
    return `${new Date(time).toISOString()} (UTC)`;
  }
}

function settingValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (typeof value === 'number' || typeof value === 'string') {
    return `${value}`;
  }
  return JSON.stringify(value) ?? '';
}

function settingsFacts(target: Record<string, unknown>): McpCardFact[] {
  const entries = Object.entries(record(target.settings)).filter(
    ([, value]) => value !== null && value !== undefined && value !== '',
  );
  if (entries.length === 0) return [];
  const shown = entries
    .slice(0, SETTINGS_SHOWN)
    .map(
      ([key, value]) =>
        `${words(key.replace(CAMEL_CASE_PATTERN, '$1 $2'))}: ${settingValue(value)}`,
    );
  const more = entries.length - shown.length;
  return fact(
    'Settings',
    `${shown.join(' · ')}${more > 0 ? ` · +${more} more` : ''}`,
  );
}

function repeats(release: Record<string, unknown>): McpCardFact[] {
  const recurrence = record(release.recurrence);
  const frequency = text(recurrence, 'frequency');
  if (!frequency || frequency === 'never') return [];
  const interval =
    typeof recurrence.interval === 'number' && recurrence.interval > 1
      ? `Every ${recurrence.interval} (${frequency})`
      : words(frequency);
  const end = text(recurrence, 'endDate');
  const times =
    typeof recurrence.maxRepeats === 'number'
      ? `${recurrence.maxRepeats} times`
      : '';
  return fact(
    'Repeats',
    [interval, times, end ? `until ${end.slice(0, 10)}` : '']
      .filter(Boolean)
      .join(', '),
  );
}

/** Comments, threads and signatures that go out with the post, in order. */
function attachmentFacts(
  release: Record<string, unknown>,
  target: Record<string, unknown>,
  platform: string,
): McpCardFact[] {
  const items = [...rows(release.attachments), ...rows(target.attachments)]
    .filter((item) => {
      const only = text(item, 'platform');
      return !only || only === platform;
    })
    .sort(
      (a, b) =>
        (typeof a.order === 'number' ? a.order : 0) -
        (typeof b.order === 'number' ? b.order : 0),
    );
  return items.flatMap((item) =>
    fact(words(text(item, 'kind') || 'comment'), text(item, 'body')),
  );
}

function coverFact(post: ReleaseReviewPost): McpCardFact[] {
  const first = post.media[0];
  if (!first) return [];
  return fact(
    'Cover',
    `${words(first.kind)} 1${post.media.length > 1 ? ` of ${post.media.length}` : ''}`,
  );
}

function holdIssue(hold: IReleasePolicyHold): McpCardIssue {
  return hold.isClearedByConfirmation
    ? {
        message: `${hold.detail} Approving here counts as that review.`,
        severity: 'warning',
      }
    : {
        message: `${hold.detail} This stays held after you approve, until a member approves it in Genfeed.`,
        severity: 'error',
      };
}

function holdsFor(
  holds: readonly IReleasePolicyHold[] | null,
  releaseIndex: number,
  platform: string,
): IReleasePolicyHold[] {
  return (holds ?? []).filter(
    (hold) =>
      (hold.index === undefined || hold.index === releaseIndex) &&
      (!hold.platform || hold.platform === platform),
  );
}

function postCards(
  snapshot: ReleaseReviewSnapshot,
  posts: readonly ReleaseReviewPost[],
  hasOwnActions: boolean,
): McpCard[] {
  const total = snapshot.releases.length;
  const seen = new Set<number>();
  return posts.map((post, position) => {
    const release = snapshot.releases[post.releaseIndex] ?? {};
    const isFirst = !seen.has(post.releaseIndex);
    seen.add(post.releaseIndex);
    const issues = holdsFor(snapshot.holds, post.releaseIndex, post.platform)
      .sort(
        (a, b) =>
          Number(a.isClearedByConfirmation) - Number(b.isClearedByConfirmation),
      )
      .map(holdIssue);
    const facts = [
      ...fact(
        'Account',
        [
          post.accountLabel,
          post.accountHandle
            ? `@${post.accountHandle.replace(LEADING_AT_PATTERN, '')}`
            : '',
        ]
          .filter(Boolean)
          .join(' ') || channelLabel(post.platform),
      ),
      ...fact('Goes out', localTime(post.scheduledAt, post.timezone)),
      ...fact('Visibility', words(text(post.target, 'visibility'))),
      ...coverFact(post),
      ...settingsFacts(post.target),
      ...repeats(release),
      ...attachmentFacts(release, post.target, post.platform),
    ];
    return {
      ...releasePostCard(
        { ...post },
        `review:${post.releaseIndex}:${position}`,
        RELEASE_REVIEW_STATUS.pending,
      ),
      facts,
      releaseIndex: post.releaseIndex,
      ...(issues.length ? { issues } : {}),
      ...(hasOwnActions && isFirst
        ? {
            actions: releaseReviewActions(
              [post.releaseIndex],
              total,
              'Approve & schedule',
            ),
          }
        : {}),
    };
  });
}

/**
 * The review card of a release call that is not confirmed yet (#13003): every
 * post in full, as it will go out, with its account, time, settings and the
 * brand Policy holds; then one closing card to approve, ask for changes or
 * reject. In a batch each release can also be answered on its own.
 */
export function buildReleaseReviewView(
  snapshot: ReleaseReviewSnapshot,
  options: ReleaseReviewViewOptions,
): McpCardView {
  const total = snapshot.releases.length;
  const canApprove = snapshot.digests !== null;
  const posts = snapshot.posts ?? [];
  const cards = postCards(
    snapshot,
    posts,
    canApprove && options.isBatch && total > 1,
  );
  const invalid = options.invalid?.length ?? 0;
  const issues: McpCardIssue[] = [
    ...(options.isStale
      ? [
          {
            message:
              'Something changed since you reviewed it (the text, media, account, time or a Policy hold), so nothing was scheduled. Review it again.',
            severity: 'error' as const,
          },
        ]
      : []),
    ...(canApprove
      ? []
      : [
          {
            message: snapshot.isTooLarge
              ? 'This is too many posts to review on one card. Confirm in the conversation, or review it in smaller parts.'
              : 'The posts could not be shown in full here, so they cannot be approved on this card. Confirm in the conversation instead.',
            severity: 'warning' as const,
          },
        ]),
    ...(snapshot.holds === null
      ? [
          {
            message:
              'The brand Policy could not be checked just now, so a post may still be held for review after you approve.',
            severity: 'warning' as const,
          },
        ]
      : []),
    ...(invalid
      ? [
          {
            message: `${invalid} invalid ${invalid === 1 ? 'release was' : 'releases were'} left out and will not be scheduled.`,
            severity: 'warning' as const,
          },
        ]
      : []),
  ];
  const actions = releaseReviewActions(
    undefined,
    total,
    total > 1 ? `Approve & schedule all ${total}` : 'Approve & schedule',
  ).filter((action) => canApprove || action.decision !== 'approve');
  const summary: McpCard = {
    actions,
    date: '',
    description: 'Nothing is scheduled until you approve.',
    facts: [
      ...fact('Posts', `${total}`),
      ...(posts.length > total ? fact('Channels', `${posts.length}`) : []),
    ],
    id: 'review:summary',
    kind: 'summary',
    platform: '',
    status: RELEASE_REVIEW_STATUS.pending,
    title:
      total === 1 ? 'Ready to schedule' : `${total} posts ready to schedule`,
    ...(issues.length ? { issues } : {}),
  };
  return {
    cards: [...cards, summary],
    isApproval: true,
    isCountHidden: true,
    layout: 'cards',
    title: 'Review before scheduling',
    total: cards.length + 1,
  };
}
