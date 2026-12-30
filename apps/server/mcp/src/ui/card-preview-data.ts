import { SCHEDULED_RELEASE_BATCH_MAX } from '@genfeedai/contracts/interfaces/content/scheduled-release-batch.interface';
import type {
  McpCard,
  McpCardAccount,
  McpCardAction,
  McpCardFact,
  McpCardPost,
  McpCardReread,
  McpCardScheduleReview,
  McpCardScheduleReviewChannel,
  McpCardStatTone,
  McpCardView,
  McpOrganizationSwitcher,
} from '@mcp/shared/interfaces/mcp-app.interface';
import { readComposer, readGeneration } from '@mcp/ui/card-composer-data';
import { readCardStoryboard } from '@mcp/ui/card-storyboard';
import { record, safeUrl, text } from '@mcp/ui/card-urls';

/**
 * Cards drawn from one result: a full scheduling review is every post of a
 * batch the chat can approve plus the closing card that answers it (#13003),
 * so none of the posts or the Approve is cut off.
 */
const CARDS_MAX = SCHEDULED_RELEASE_BATCH_MAX + 1;
/** Slides drawn on one card: the longest carousel a platform takes. */
export const CARD_MEDIA_MAX = 35;
/** Posts listed on one card. */
const POSTS_MAX = 10;
/** Settings and holds listed on one reviewed post, so none is hidden. */
const REVIEW_LINES_MAX = 200;
/** Colours reach a style attribute, so only plain hex passes. */
const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** The connected account a row names; an avatar must come from a trusted origin. */
function readAccount(
  value: unknown,
  platform: string,
): McpCardAccount | undefined {
  const account = record(value);
  const handle = text(account.handle);
  const name = text(account.name);
  const avatarUrl = safeUrl(account.avatarUrl);
  if (!platform || (!handle && !name && !avatarUrl)) return undefined;
  return { platform, avatarUrl, handle, name };
}
function card(value: unknown): McpCard | undefined {
  const row = record(value);
  if (
    ![
      'post',
      'article',
      'image',
      'video',
      'audio',
      'media',
      'summary',
    ].includes(text(row.kind))
  )
    return undefined;
  return {
    id: text(row.id),
    title: text(row.title),
    description: text(row.description),
    body: text(row.body) || undefined,
    organization: text(row.organization) || undefined,
    kind: row.kind as McpCard['kind'],
    status: text(row.status),
    platform: text(row.platform),
    date: text(row.date),
    url: safeUrl(row.url),
    thumbnailUrl: safeUrl(row.thumbnailUrl),
    mediaUrl: safeUrl(row.mediaUrl),
    avatarUrl: safeUrl(row.avatarUrl),
    account: readAccount(row.account, text(row.platform)),
    composer: readComposer(row.composer),
    storyboard: readCardStoryboard(row.storyboard),
    generation: readGeneration(row.generation),
    issues: Array.isArray(row.issues)
      ? row.issues.slice(0, 12).flatMap((value) => {
          const item = record(value);
          return text(item.message) &&
            (item.severity === 'error' || item.severity === 'warning')
            ? [{ message: text(item.message), severity: item.severity }]
            : [];
        })
      : undefined,
    actions: Array.isArray(row.actions)
      ? row.actions.slice(0, 6).flatMap((value): McpCardAction[] => {
          const item = record(value);
          if (item.kind === 'select_brand' && text(item.brandId))
            return [
              {
                kind: 'select_brand',
                brandId: text(item.brandId),
                label: text(item.label) || 'Select',
              },
            ];
          if (
            item.kind === 'resolve_approval' &&
            text(item.approvalId) &&
            (item.decision === 'approve' ||
              item.decision === 'decline' ||
              item.decision === 'request_changes')
          )
            return [
              {
                kind: 'resolve_approval',
                approvalId: text(item.approvalId),
                decision: item.decision,
                label: text(item.label) || 'Approve',
                organization: text(row.organization) || undefined,
                ...(typeof item.postCount === 'number' &&
                Number.isSafeInteger(item.postCount) &&
                item.postCount > 0
                  ? { postCount: item.postCount }
                  : {}),
              },
            ];
          const followUp = readFollowUp(item);
          return followUp ? [followUp] : [];
        })
      : undefined,
    isOnlyWhilePending: row.isOnlyWhilePending === true || undefined,
    linkLabel: text(row.linkLabel) || undefined,
    author: {
      name: text(record(row.author).name),
      handle: text(record(row.author).handle),
      avatarUrl: safeUrl(record(row.author).avatarUrl),
    },
    media: Array.isArray(row.media)
      ? row.media.slice(0, CARD_MEDIA_MAX).flatMap((value, index) => {
          const item = record(value);
          return ['image', 'video', 'audio'].includes(text(item.kind))
            ? [
                {
                  id: text(item.id) || `media-${index}`,
                  kind: item.kind as 'image' | 'video' | 'audio',
                  url: safeUrl(item.url),
                  thumbnailUrl: safeUrl(item.thumbnailUrl),
                },
              ]
            : [];
        })
      : undefined,
    mediaKind: ['image', 'video', 'audio'].includes(text(row.mediaKind))
      ? (row.mediaKind as McpCard['mediaKind'])
      : undefined,
    attachments: Array.isArray(row.attachments)
      ? row.attachments.filter((kind): kind is 'image' | 'video' | 'audio' =>
          ['image', 'video', 'audio'].includes(text(kind)),
        )
      : undefined,
    hasAvatar: row.hasAvatar === true,
    facts: readFacts(row.facts, 12),
    promptFacts: readFacts(row.promptFacts, 24),
    metrics: Array.isArray(row.metrics)
      ? row.metrics.slice(0, 6).flatMap((value) => {
          const item = record(value);
          const trend = record(item.trend);
          return text(item.label) && text(item.value)
            ? [
                {
                  label: text(item.label),
                  value: text(item.value),
                  isPrimary: item.isPrimary === true,
                  progress:
                    typeof item.progress === 'number' &&
                    Number.isFinite(item.progress)
                      ? Math.max(0, Math.min(100, item.progress))
                      : undefined,
                  trend: ['up', 'down', 'flat'].includes(text(trend.direction))
                    ? {
                        direction: text(trend.direction) as
                          | 'up'
                          | 'down'
                          | 'flat',
                        label: text(trend.label),
                      }
                    : undefined,
                },
              ]
            : [];
        })
      : undefined,
    posts: readPosts(row.posts),
    reread: readReread(row.reread),
    scheduleReview: readScheduleReview(row.scheduleReview),
    isPending: row.isPending === true,
    progress:
      typeof row.progress === 'number' && Number.isFinite(row.progress)
        ? Math.max(0, Math.min(100, row.progress))
        : undefined,
    stage: text(row.stage),
  };
}
function readTone(value: unknown): McpCardStatTone | undefined {
  return value === 'info' || value === 'success' ? value : undefined;
}
function readFollowUp(value: unknown) {
  const item = record(value);
  if (item.kind !== 'follow_up' || !text(item.label) || !text(item.prompt))
    return undefined;
  return {
    ...(item.isIndependent === true ? { isIndependent: true as const } : {}),
    kind: 'follow_up' as const,
    label: text(item.label).slice(0, 40),
    prompt: text(item.prompt).slice(0, 600),
  };
}
function readPosts(value: unknown): McpCardPost[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.slice(0, POSTS_MAX).map((entry, index): McpCardPost => {
    const item = record(entry);
    const cover = record(item.cover);
    const coverUrl = safeUrl(cover.url);
    const multiple = record(item.multiple);
    const platform = text(record(item.account).platform);
    return {
      account:
        readAccount(item.account, platform) ??
        (platform ? { platform } : undefined),
      actions: (Array.isArray(item.actions) ? item.actions : [])
        .slice(0, 2)
        .flatMap((action) => readFollowUp(action) ?? []),
      cover: coverUrl
        ? { kind: cover.kind === 'video' ? 'video' : 'image', url: coverUrl }
        : undefined,
      date: text(item.date) || undefined,
      details: strings(item.details),
      group: text(item.group) || undefined,
      id: text(item.id) || `post-${index}`,
      linkLabel: text(item.linkLabel) || undefined,
      multiple: text(multiple.value)
        ? { tone: readTone(multiple.tone), value: text(multiple.value) }
        : undefined,
      stats: (Array.isArray(item.stats) ? item.stats : []).flatMap((entry) => {
        const stat = record(entry);
        return text(stat.label) && text(stat.value)
          ? [
              {
                label: text(stat.label),
                tone: readTone(stat.tone),
                value: text(stat.value),
              },
            ]
          : [];
      }),
      text: text(item.text),
      url: safeUrl(item.url),
    };
  });
}
/** Only the two reads a list card may repeat; anything else is ignored. */
function readReread(value: unknown): McpCardReread | undefined {
  const { action, input } = record(value);
  return action === 'performance' || action === 'worked'
    ? { action, input: record(input) }
    : undefined;
}
function readFacts(value: unknown, limit: number): McpCardFact[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.slice(0, limit).flatMap((entry) => {
    const item = record(entry);
    return text(item.label) && text(item.value)
      ? [
          {
            label: text(item.label),
            value: text(item.value),
            status: text(item.status) || undefined,
            items: Array.isArray(item.items)
              ? item.items.slice(0, 50).flatMap((chipEntry) => {
                  const chip = record(chipEntry);
                  return text(chip.label)
                    ? [
                        {
                          label: text(chip.label),
                          account: readAccount(
                            chip.account,
                            text(chip.platform),
                          ),
                          avatarUrl: safeUrl(chip.avatarUrl),
                          color: HEX_COLOR_PATTERN.test(text(chip.color))
                            ? text(chip.color)
                            : undefined,
                          hasAvatar: chip.hasAvatar === true || undefined,
                          maker: text(chip.maker) || undefined,
                          platform: text(chip.platform) || undefined,
                          status: text(chip.status) || undefined,
                        },
                      ]
                    : [];
                })
              : undefined,
          },
        ]
      : [];
  });
}
function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .slice(0, REVIEW_LINES_MAX)
        .map((entry) => text(entry))
        .filter(Boolean)
    : [];
}
/** A post's lines on a scheduling review card, as the server drew them. */
function readScheduleReview(value: unknown): McpCardScheduleReview | undefined {
  const row = record(value);
  if (
    !text(row.approvalId) ||
    typeof row.index !== 'number' ||
    !Number.isSafeInteger(row.index)
  )
    return undefined;
  return {
    approvalId: text(row.approvalId),
    canLeaveOut: row.canLeaveOut === true,
    channels: (Array.isArray(row.channels) ? row.channels : []).map(
      (entry): McpCardScheduleReviewChannel => {
        const channel = record(entry);
        return {
          label: text(channel.label),
          scheduledAt: text(channel.scheduledAt),
          text: text(channel.text),
          timezone: text(channel.timezone),
        };
      },
    ),
    holds: strings(row.holds),
    index: row.index,
    scheduledAt: text(row.scheduledAt),
    settings: strings(row.settings),
    timezone: text(row.timezone),
  };
}
/** The cards a result carries, each read field by field from untrusted JSON. */
function cards(value: unknown): McpCard[] {
  return Array.isArray(value)
    ? value
        .slice(0, CARDS_MAX)
        .map(card)
        .filter((item): item is McpCard => Boolean(item))
    : [];
}

function readOrganizations(
  value: unknown,
): McpOrganizationSwitcher | undefined {
  const switcher = record(value);
  if (!Array.isArray(switcher.choices)) return undefined;
  return {
    activeId: text(switcher.activeId),
    canSwitch: switcher.canSwitch === true,
    choices: switcher.choices.slice(0, 50).flatMap((entry) => {
      const choice = record(entry);
      return text(choice.id)
        ? [
            {
              id: text(choice.id),
              isActive: choice.isActive === true,
              label: text(choice.label) || 'Organization',
            },
          ]
        : [];
    }),
  };
}

/** The cards of a tool result, or nothing when it carries none. */
export function readView(result: unknown): McpCardView | undefined {
  const data = record(result);
  const view = record(record(data.structuredContent).genfeedCards);
  // Only a queued approval attaches cards to an error result.
  if (!Array.isArray(view.cards) || (data.isError && !view.isApproval))
    return undefined;
  const calendar = record(view.calendar);
  return {
    organizations: readOrganizations(view.organizations),
    cards: cards(view.cards),
    title: text(view.title) || 'Genfeed content',
    isCountHidden: view.isCountHidden === true,
    isApproval: view.isApproval === true,
    isStatusCheck: view.isStatusCheck === true,
    total:
      typeof view.total === 'number' && Number.isFinite(view.total)
        ? Math.max(0, view.total)
        : view.cards.length,
    layout: [
      'posts',
      'media',
      'calendar',
      'organizations',
      'versions',
    ].includes(text(view.layout))
      ? (view.layout as McpCardView['layout'])
      : 'cards',
    calendar: {
      days: Array.isArray(calendar.days)
        ? calendar.days.map((value) => {
            const day = record(value);
            return {
              date: text(day.date),
              isGap: day.isGap === true,
              posts: cards(day.posts),
            };
          })
        : [],
      draftsCount:
        typeof calendar.draftsCount === 'number'
          ? Math.max(0, calendar.draftsCount)
          : 0,
    },
  };
}

export function readFirstCard(result: unknown): McpCard | undefined {
  return readView(result)?.cards[0];
}
