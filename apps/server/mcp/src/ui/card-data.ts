import { createHash } from 'node:crypto';
import {
  getMcpCardKind,
  isMcpCardedOperation,
  type McpToolOutput,
} from '@genfeedai/actions';
import { describeProviderDraft } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import {
  buildResultFollowUps,
  isResultAssetId,
} from '@genfeedai/contracts/constants';
import type { AgentUiAction } from '@genfeedai/contracts/interfaces';
import { stripHtmlToPlainText } from '@genfeedai/helpers/security/strip-html.helper';
import {
  DM_SANS_FONT_RESOURCE_PATH,
  staticSurfaceFontCss,
} from '@genfeedai/ui/static/font';
import type {
  McpAppResult,
  McpCalendarDay,
  McpCard,
  McpCardFact,
  McpCardKind,
  McpCardLayout,
  McpCardView,
  McpMediaKind,
} from '@mcp/shared/interfaces/mcp-app.interface';
import {
  buildAccountView,
  buildBrandsView,
  buildOrganizationsView,
} from '@mcp/ui/card-account-views';
import {
  buildActionCardView,
  hasActionCardView,
} from '@mcp/ui/card-action-views';
import {
  buildCapabilitiesView,
  buildReadinessView,
  buildValidationView,
} from '@mcp/ui/card-channel-views';
import {
  accountOf,
  approvalButtons,
  autoModelFacts,
  fact,
  formatAmount,
  record,
  rows,
  safeCardUrl,
  structuredPromptFacts,
  summaryCard,
  text,
  vocabularyFacts,
  withoutBrandLogos,
  words,
} from '@mcp/ui/card-fields';
import { buildGenericView } from '@mcp/ui/card-generic-view';
import { CARD_MEDIA_MAX } from '@mcp/ui/card-preview-data';
import {
  postScheduleReview,
  readScheduleReview,
  scheduleReviewSummary,
} from '@mcp/ui/card-schedule-review';
import {
  buildToolDiscoveryView,
  buildToolView,
  uploadedMediaRow,
} from '@mcp/ui/card-tool-views';
import preview from '@mcp/ui/preview-client.tsx?mcp-preview';

// Shared components/styles also change the resource; never reuse a cached view.
export const MCP_CARD_RESOURCE_HASH = createHash('sha256')
  .update(preview.script)
  .update(preview.css)
  .update(staticSurfaceFontCss)
  .update(DM_SANS_FONT_RESOURCE_PATH)
  .digest('hex')
  .slice(0, 12);
const MCP_CARD_RESOURCE_URI_PREFIX = 'ui://genfeed/content-cards-v5-';
export const MCP_CARD_RESOURCE_URI = `${MCP_CARD_RESOURCE_URI_PREFIX}${MCP_CARD_RESOURCE_HASH}.html`;
const MCP_CARD_RESOURCE_URI_PATTERN = new RegExp(
  `^${MCP_CARD_RESOURCE_URI_PREFIX}[0-9a-f]{12}\\.html$`,
);

/**
 * The card view of any build. The hash changes with every deploy, but hosts
 * (ChatGPT in particular) keep reading the URI from a tool list they cached
 * earlier. Every build serves the current view for those URIs rather than
 * failing the widget with an error.
 */
export function isContentCardsUri(uri: unknown): uri is string {
  return typeof uri === 'string' && MCP_CARD_RESOURCE_URI_PATTERN.test(uri);
}
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';

/** Statuses of a media job that has not produced its output yet. */
const PENDING_STATUSES = new Set([
  'generating',
  'in_progress',
  'pending',
  'processing',
  'queued',
  'running',
  'started',
]);

const CALENDAR_MAX_DAYS = 31;

/** Tools whose result is a fresh image or video the person decides what to do with. */
const FOLLOW_UP_TOOLS: ReadonlySet<string> = new Set([
  'generate',
  'get_job_status',
  'transform_media',
]);

/** A finished image or video carries the buttons that continue the work from it. */
function withFollowUps(item: McpCard): McpCard {
  if (
    (item.kind !== 'image' && item.kind !== 'video') ||
    item.isPending ||
    !item.url ||
    !isResultAssetId(item.id) ||
    FAILED_STATUS_PATTERN.test(item.status)
  ) {
    return item;
  }
  const actions = buildResultFollowUps(item.kind, item.id).map((followUp) => ({
    kind: 'follow_up' as const,
    label: followUp.label,
    prompt: followUp.prompt,
  }));
  return actions.length ? { ...item, actions } : item;
}

/** Tools whose card draws a brand or organization logo the model must not get. */
const BRAND_LOGO_TOOLS: ReadonlySet<string> = new Set([
  'get_account',
  'get_brands',
  'get_orgs',
  'onboard_brand',
]);

const FAILED_STATUS_PATTERN = /cancel|error|fail|reject/i;

/** Short host status lines shown while a tool runs and once it returns. */
const INVOCATION_STATUS: Readonly<
  Record<McpCardKind, { invoked: string; invoking: string }>
> = {
  article: { invoked: 'Article ready', invoking: 'Loading articles…' },
  audio: { invoked: 'Audio ready', invoking: 'Preparing audio…' },
  image: { invoked: 'Image ready', invoking: 'Preparing image…' },
  media: { invoked: 'Media ready', invoking: 'Working on media…' },
  post: { invoked: 'Posts ready', invoking: 'Loading posts…' },
  summary: { invoked: 'Summary ready', invoking: 'Loading summary…' },
  video: { invoked: 'Video ready', invoking: 'Preparing video…' },
};

/**
 * Links a tool to the content-card view. `ui.resourceUri` is the MCP Apps
 * key; the flat `ui/resourceUri` is the legacy spelling older hosts read, and
 * `openai/outputTemplate` is the ChatGPT alias. Text `content` stays the
 * fallback for hosts that render no UI.
 */
export function withCardMetadata(tool: McpToolOutput): McpToolOutput {
  const kind = getMcpCardKind(tool.name);
  // The approval card's buttons call this tool; hosts keep it from the model.
  if (tool.name === 'answer_approval') {
    return { ...tool, _meta: { ...tool._meta, ui: { visibility: ['app'] } } };
  }
  if (!kind && tool.name !== 'resolve_approval') return tool;
  const status = INVOCATION_STATUS[kind ?? 'post'];
  return {
    ...tool,
    _meta: {
      ...tool._meta,
      'openai/outputTemplate': MCP_CARD_RESOURCE_URI,
      'openai/toolInvocation/invoked': status.invoked,
      'openai/toolInvocation/invoking': status.invoking,
      ui: { resourceUri: MCP_CARD_RESOURCE_URI },
      'ui/resourceUri': MCP_CARD_RESOURCE_URI,
    },
  };
}

function cardKind(
  row: Record<string, unknown>,
  fallback: McpCardKind,
): McpCardKind {
  const kind = text(row, 'kind', 'assetKind', 'category').toLowerCase();
  if (kind === 'image' || kind === 'video' || kind === 'audio') return kind;
  if (kind === 'music' || kind === 'voice') return 'audio';
  if (kind === 'avatar') return 'image';
  return fallback;
}

function mediaKind(row: Record<string, unknown>): McpMediaKind | undefined {
  const kind = cardKind(row, 'media');
  return kind === 'image' || kind === 'video' || kind === 'audio'
    ? kind
    : undefined;
}

/**
 * Listed posts carry `media: [{ assetId, kind, order }]` without URLs, so the
 * preview shows what is attached; a media item that does carry a URL plays.
 */
function postMedia(row: Record<string, unknown>): Partial<McpCard> {
  if (!Array.isArray(row.media)) return {};
  const items = row.media.slice(0, CARD_MEDIA_MAX).map(record);
  const attachments = items.flatMap((item) => {
    const kind = mediaKind(item);
    return kind ? [kind] : [];
  });
  const media = items.flatMap((item, index) => {
    const kind = mediaKind(item);
    return kind
      ? [
          {
            id: text(item, 'assetId', 'id') || `media-${index}`,
            kind,
            url: safeCardUrl(text(item, 'url', 'cdnUrl')),
            thumbnailUrl: safeCardUrl(text(item, 'thumbnailUrl')),
          },
        ]
      : [];
  });
  const playable = items.find(
    (item) => mediaKind(item) && safeCardUrl(text(item, 'url', 'cdnUrl')),
  );
  return {
    ...(attachments.length ? { attachments, media } : {}),
    ...(playable
      ? {
          mediaKind: mediaKind(playable),
          mediaUrl: safeCardUrl(text(playable, 'url', 'cdnUrl')),
        }
      : {}),
  };
}

function postAuthor(row: Record<string, unknown>): Partial<McpCard> {
  const author = record(row.author);
  const name = text(author, 'name');
  const handle = text(author, 'handle');
  const avatarUrl = safeCardUrl(text(author, 'avatarUrl'));
  return name || handle || avatarUrl
    ? { author: { name, handle, avatarUrl } }
    : {};
}

function progress(row: Record<string, unknown>): number | undefined {
  const value = row.progress ?? row.generationProgress;
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(100, Math.max(0, Math.round(value)))
    : undefined;
}

const TRAILING_ELLIPSIS_PATTERN = /(?:\.{3}|…)$/u;

/** A generated asset is labelled with its prompt cut short; that names nothing. */
function isPromptEcho(title: string, row: Record<string, unknown>): boolean {
  const prompt = text(row, 'prompt', 'generationPrompt');
  const head = title.replace(TRAILING_ELLIPSIS_PATTERN, '').trim();
  return Boolean(prompt && head) && prompt.startsWith(head);
}

/** Live, but not for everyone; only the legacy status says so. */
const LIMITED_VISIBILITY_STATUSES = new Set(['private', 'unlisted']);

/**
 * A post's own state. The legacy status reads "scheduled" for a paused,
 * cancelled or skipped post, so the state wins.
 */
function postStatus(row: Record<string, unknown>): string {
  const status = text(row, 'status');
  return LIMITED_VISIBILITY_STATUSES.has(status.toLowerCase())
    ? status
    : text(row, 'state', 'executionState', 'status');
}

function card(row: Record<string, unknown>, kind: McpCardKind): McpCard {
  const resolvedKind = cardKind(row, kind);
  // A draft delivered to the provider is not live; say where it waits.
  const status =
    row.isProviderDraft === true
      ? describeProviderDraft(text(row, 'platform'))
      : resolvedKind === 'post'
        ? postStatus(row)
        : text(row, 'status', 'state', 'executionState');
  const url = safeCardUrl(
    text(row, 'url', 'cdnUrl', 'publishedUrl', 'draftUrl'),
  );
  const isMedia = ['audio', 'image', 'media', 'video'].includes(resolvedKind);
  const isPending =
    isMedia && !url && PENDING_STATUSES.has(status.toLowerCase());
  const stage = text(row, 'stage', 'generationStage');
  const promptFacts = isMedia ? structuredPromptFacts(row) : [];
  const facts = isMedia
    ? [
        ...vocabularyFacts(row.generationHarness),
        ...autoModelFacts(row.generationHarness),
      ]
    : [];
  // The readable sections replace the prompt prose they were made from.
  const description = text(
    row,
    'description',
    'excerpt',
    'content',
    ...(promptFacts.length ? [] : ['prompt']),
    'text',
    'message',
  );
  const isFailed = isMedia && FAILED_STATUS_PATTERN.test(status);
  const failureReason = isFailed
    ? text(row, 'generationError', 'failureReason')
    : '';
  const title = text(row, 'title', 'label', 'name');
  return {
    ...(resolvedKind === 'post'
      ? { ...postMedia(row), ...postAuthor(row) }
      : {}),
    ...(isPending ? { isPending, progress: progress(row) } : {}),
    ...(isPending && stage ? { stage } : {}),
    ...(facts.length ? { facts } : {}),
    ...(promptFacts.length ? { promptFacts } : {}),
    ...(failureReason ? { failureReason: failureReason.slice(0, 600) } : {}),
    ...(resolvedKind === 'article' && text(row, 'content')
      ? { body: stripHtmlToPlainText(text(row, 'content')).slice(0, 60000) }
      : {}),
    date: text(row, 'scheduledDate', 'scheduledAt', 'publishedAt', 'createdAt'),
    description: (resolvedKind === 'post' || resolvedKind === 'article'
      ? stripHtmlToPlainText(description)
      : description
    ).slice(0, 4000),
    id: text(
      row,
      'id',
      'assetId',
      'articleId',
      'ingredientId',
      'postId',
      'jobId',
    ),
    kind: resolvedKind,
    platform: text(row, 'platform'),
    status,
    thumbnailUrl: safeCardUrl(
      text(row, 'thumbnailUrl', 'thumbnail', 'posterUrl'),
    ),
    title: (
      (title && !(isMedia && isPromptEcho(title, row)) ? title : '') ||
      `${resolvedKind.charAt(0).toUpperCase()}${resolvedKind.slice(1)}`
    ).slice(0, 240),
    url,
  };
}

function isoDay(value: unknown): string | undefined {
  if (typeof value !== 'string' && !(value instanceof Date)) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? undefined
    : date.toISOString().slice(0, 10);
}

/**
 * `get_posts {days}` returns a page of `scheduled` posts and `gapDays` for the
 * coming days. Every day in the window becomes a column: its posts, or a gap.
 */
function buildCalendarView(data: Record<string, unknown>): McpCardView {
  const scheduled = Array.isArray(data.scheduled) ? data.scheduled : [];
  const toDays = (value: unknown): string[] =>
    (Array.isArray(value) ? value : []).flatMap((item) => {
      const day = isoDay(item);
      return day ? [day] : [];
    });
  const gapDays = new Set(toDays(data.gapDays));
  const windowDays = toDays(data.dayKeys);
  const postsByDay = new Map<string, McpCard[]>();
  for (const value of scheduled.slice(0, 200)) {
    const row = record(value);
    // localDate is the day in the calendar's timezone; the UTC day of
    // scheduledDate would put a late-evening post on the next day's column.
    const day = isoDay(row.localDate) ?? isoDay(row.scheduledDate);
    if (!day) continue;
    const post = card(row, 'post');
    postsByDay.set(day, [...(postsByDay.get(day) ?? []), post]);
  }
  // Every day of the requested window is a column, even when its posts are on
  // a later page. A day is a gap only when the producer says so: a day can
  // hold a failed post and still be empty, and an unloaded day is not a gap.
  const hasGapInfo = Array.isArray(data.gapDays);
  const days: McpCalendarDay[] = [
    ...new Set([...windowDays, ...gapDays, ...postsByDay.keys()]),
  ]
    .sort()
    .slice(0, CALENDAR_MAX_DAYS)
    .map((date) => {
      const posts = (postsByDay.get(date) ?? []).sort((a, b) =>
        a.date.localeCompare(b.date),
      );
      return {
        date,
        isGap: hasGapInfo ? gapDays.has(date) : posts.length === 0,
        posts,
      };
    });
  const draftsCount =
    typeof data.draftsCount === 'number' && Number.isFinite(data.draftsCount)
      ? data.draftsCount
      : 0;
  return {
    calendar: { days, draftsCount },
    cards: days.flatMap((day) => day.posts),
    layout: 'calendar',
    title: 'Content calendar',
    total:
      typeof data.totalCount === 'number' && Number.isFinite(data.totalCount)
        ? data.totalCount
        : scheduled.length,
  };
}

const VIEW_TITLES: Readonly<Record<string, string>> = {
  create_post: 'Draft post',
  generate: 'Generation',
  generate_content: 'Generated content',
  get_articles: 'Articles',
  get_assets: 'Library',
  get_job_status: 'Generation',
  get_posts: 'Posts',
  transform_media: 'Media',
};

function layoutFor(kind: McpCardKind): McpCardLayout {
  if (kind === 'post') return 'posts';
  if (kind === 'article' || kind === 'summary') return 'cards';
  return 'media';
}

/** Scheduled release tools: the release, its status and where it goes. */
/**
 * The receipt of a scheduled batch (#13003): how many posts were scheduled,
 * left out by the reviewer, or refused, with the reason for each refusal, so a
 * partly scheduled batch never reads as fully done.
 */
function buildBatchReceiptView(data: Record<string, unknown>): McpCardView {
  const scheduled = rows(data.created).length;
  const failures = rows(data.errors);
  const leftOut = Array.isArray(data.excludedIndexes)
    ? data.excludedIndexes.length
    : 0;
  const total =
    typeof data.total === 'number'
      ? data.total
      : scheduled + failures.length + leftOut;
  const isComplete = scheduled === total;
  const card = summaryCard(
    isComplete
      ? `Scheduled ${scheduled} ${scheduled === 1 ? 'post' : 'posts'}`
      : `Scheduled ${scheduled} of ${total} posts`,
    [
      ...fact('Scheduled', scheduled),
      ...(leftOut ? fact('Left out by the reviewer', leftOut) : []),
      ...(failures.length
        ? fact('Could not be scheduled', failures.length)
        : []),
      ...failures.flatMap((failure) => {
        const index = failure.index;
        return fact(
          typeof index === 'number' ? `Post ${index + 1}` : 'Post',
          text(failure, 'message'),
        );
      }),
    ],
    {
      id: 'scheduled-batch',
      status: failures.length ? 'Partly scheduled' : 'Scheduled',
    },
  );
  return {
    cards: [card],
    isCountHidden: true,
    layout: 'cards',
    title: 'Scheduled posts',
    total: 1,
  };
}

/**
 * Every reply queued behind the release's posts: the release-wide ones once,
 * then what each channel adds. A channel reply that repeats a release-wide one
 * is published once, so it is listed once.
 */
function replyFacts(
  release: Record<string, unknown>,
  targets: Record<string, unknown>[],
): McpCardFact[] {
  const repliesOf = (owner: Record<string, unknown>) =>
    (Array.isArray(owner.attachments) ? owner.attachments : [])
      .map(record)
      .filter((reply) => ['comment', 'thread'].includes(text(reply, 'kind')));
  const reply = (entry: Record<string, unknown>, channel: string) =>
    fact(
      `${text(entry, 'kind') === 'thread' ? 'Thread post' : 'Comment'} (${channel})`,
      text(entry, 'body'),
    );

  const shared = repliesOf(release);
  return [
    ...shared.flatMap((entry) =>
      reply(entry, text(entry, 'platform') || 'all channels'),
    ),
    ...targets.flatMap((target) => {
      const platform = text(target, 'platform');
      return repliesOf(target)
        .filter(
          (entry) =>
            !shared.some(
              (other) =>
                text(other, 'kind') === text(entry, 'kind') &&
                text(other, 'body') === text(entry, 'body') &&
                (!text(other, 'platform') ||
                  text(other, 'platform') === platform),
            ),
        )
        .flatMap((entry) => reply(entry, platform));
    }),
  ];
}

function buildReleaseView(resource: Record<string, unknown>): McpCardView {
  if (Array.isArray(resource.created)) return buildBatchReceiptView(resource);
  // Some release answers still carry their fields under `attributes`.
  const data = { ...resource, ...record(resource.attributes) };
  const targets = (Array.isArray(data.targets) ? data.targets : []).map(record);
  const channels = targets.flatMap((target) => {
    const platform = text(target, 'platform');
    return platform
      ? [
          {
            account: accountOf(target, platform),
            label: platform,
            platform,
            status:
              target.isProviderDraft === true
                ? describeProviderDraft(platform)
                : text(target, 'executionState', 'status'),
          },
        ]
      : [];
  });
  const card = summaryCard(
    text(data, 'title') || 'Scheduled release',
    [
      ...(channels.length
        ? [
            {
              items: channels,
              label: 'Channels',
              value: channels.map((channel) => channel.label).join(', '),
            },
          ]
        : []),
      ...fact('Brand', text(data, 'brandName')),
      ...fact('Timezone', text(data, 'timezone')),
      ...replyFacts(data, targets),
    ],
    {
      date: text(data, 'scheduledAt', 'publishedAt'),
      description: stripHtmlToPlainText(text(data, 'baseContent')).slice(
        0,
        4000,
      ),
      id: text(data, 'id'),
      status: words(text(data, 'status')),
    },
  );
  return {
    cards: [card],
    isCountHidden: true,
    layout: 'cards',
    title: 'Scheduled release',
    total: 1,
  };
}

/**
 * A queued batch of scheduled posts (#10134): every post in full (its whole
 * text, never capped) and one Approve all button for the batch. A batch that
 * could not be previewed in full offers only the link to the web review.
 */
function buildBatchApprovalView(
  data: Record<string, unknown>,
  batch: Record<string, unknown>,
): McpCardView {
  const approvalId = text(data, 'approvalId');
  const posts = rows(batch.posts);
  const total = typeof batch.total === 'number' ? batch.total : posts.length;
  const omitted = Math.max(0, total - posts.length);
  const invalid = rows(batch.invalid).length;
  const review = readScheduleReview(data);
  const postCards = posts.map((post) => {
    const scheduleReview =
      review && postScheduleReview(data, batch, review, post);
    return {
      ...card(
        {
          author: {
            handle: text(post, 'accountHandle'),
            name: text(post, 'accountLabel'),
          },
          id: `${approvalId}:${typeof post.index === 'number' ? post.index : ''}`,
          kind: 'post',
          media: rows(post.media),
          platform: text(post, 'platform'),
          scheduledAt: text(post, 'scheduledAt'),
          title: text(post, 'title'),
        },
        'post',
      ),
      description: text(post, 'text'),
      ...(scheduleReview ? { scheduleReview } : {}),
    };
  });
  if (review) {
    return {
      cards: [...postCards, scheduleReviewSummary(data, batch, review)],
      isApproval: true,
      isCountHidden: true,
      layout: 'cards',
      title: 'Review before scheduling',
      total: postCards.length + 1,
    };
  }
  const closing = summaryCard(
    omitted > 0
      ? `+${omitted} more ${omitted === 1 ? 'post' : 'posts'}`
      : `${total} ${total === 1 ? 'post' : 'posts'} waiting for approval`,
    [...(invalid > 0 ? fact('Left out as invalid', `${invalid}`) : [])],
    {
      ...approvalButtons(
        approvalId,
        batch.isApprovableHere === true && data.canApproveInCard === true,
        false,
        total > 1 ? `Approve all ${total}` : 'Approve',
      ),
      description:
        batch.isApprovableHere === true
          ? 'Nothing is scheduled until you approve.'
          : `Nothing is scheduled yet. Read every post in Genfeed and approve once; Genfeed then schedules all ${total}.`,
      id: approvalId,
      linkLabel:
        omitted > 0 ? `Review all ${total} in Genfeed` : 'Review in Genfeed',
      status: 'pending_approval',
      url: safeCardUrl(text(data, 'nextStepUrl')),
    },
  );
  return {
    cards: [...postCards, closing],
    isApproval: true,
    isCountHidden: true,
    layout: 'cards',
    title: 'Approval needed',
    total: postCards.length + 1,
  };
}

/**
 * A write that waits for a person: what it is, what it costs, and Approve /
 * Decline buttons when this connection may resolve it. The result is an error
 * so the model knows nothing ran; the card is how the person acts on it.
 */
function buildApprovalView(
  data: Record<string, unknown>,
): McpCardView | undefined {
  const approvalId = text(data, 'approvalId');
  if (text(data, 'code') !== 'approval_pending' || !approvalId) {
    return undefined;
  }
  if (data.batch && typeof data.batch === 'object') {
    return buildBatchApprovalView(data, record(data.batch));
  }
  const credits =
    typeof data.estimatedCredits === 'number' &&
    !(typeof data.maximumCredits === 'number' && text(data, 'pricingSummary'))
      ? data.estimatedCredits
      : undefined;
  const card = summaryCard(
    words(text(data, 'toolName')) || 'Action',
    [
      ...(Array.isArray(data.adFacts) ? data.adFacts : []).flatMap((item) =>
        fact(text(record(item), 'label'), record(item).value),
      ),
      ...(credits === undefined
        ? []
        : fact('Estimated cost', `${formatAmount(credits)} credits`)),
    ],
    {
      ...approvalButtons(
        approvalId,
        data.canApproveInCard === true,
        data.canResolveApproval === true || data.canApproveInCard === true,
      ),
      description:
        text(data, 'pricingSummary') ||
        'This action needs your approval before it runs.',
      id: approvalId,
      linkLabel: 'Review in Genfeed',
      status: 'pending_approval',
      url: safeCardUrl(text(data, 'nextStepUrl')),
    },
  );
  return {
    cards: [card],
    isApproval: true,
    isCountHidden: true,
    layout: 'cards',
    title: 'Approval needed',
    total: 1,
  };
}

/** Adds the approval card to a queued-write result; other errors pass through. */
export function withApprovalCard<
  T extends { isError?: boolean; structuredContent?: object },
>(result: T): T & { structuredContent?: { genfeedCards?: McpCardView } } {
  const content = result.structuredContent;
  if (!result.isError || !content) return result;
  const view = buildApprovalView(record(content));
  return view
    ? { ...result, structuredContent: { ...content, genfeedCards: view } }
    : result;
}

/** The card written for an operation, or nothing when it has none of its own. */
export function buildOwnCardView(
  name: string,
  payload: unknown,
  actions: readonly AgentUiAction[] = [],
  input: Record<string, unknown> = {},
): McpCardView | undefined {
  const baseKind = getMcpCardKind(name);
  const data = record(payload);
  // The app's own card of the same call, else its data: never the release view.
  if (hasActionCardView(name)) {
    return buildActionCardView(name, data, actions, input);
  }
  if (name === 'get_account') return buildAccountView(data);
  if (name === 'get_brands') return buildBrandsView(data);
  if (name === 'get_orgs') {
    return buildOrganizationsView(data);
  }
  if (name === 'get_brand_publishing_readiness') {
    return buildReadinessView(payload);
  }
  if (name === 'get_scheduler_capabilities') {
    return buildCapabilitiesView(payload);
  }
  if (name === 'validate_scheduler_target') return buildValidationView(payload);
  const toolView = buildToolView(name, payload, input);
  if (toolView === 'media') {
    return {
      cards: [card(uploadedMediaRow(data), 'media')],
      layout: 'media',
      title: 'Upload',
      total: 1,
    };
  }
  if (toolView) return toolView;
  if (!baseKind) return undefined;
  if (baseKind === 'summary') return buildReleaseView(data);
  if (name === 'get_posts' && Array.isArray(data.gapDays)) {
    return buildCalendarView(data);
  }
  const kind: McpCardKind =
    name === 'generate_content' && text(data, 'articleId')
      ? 'article'
      : baseKind;
  if (
    name === 'generate_content' &&
    kind === 'post' &&
    Array.isArray(data.variations)
  ) {
    const variations = data.variations
      .map(record)
      .filter((row) => text(row, 'content'));
    if (variations.length) {
      const cards = variations.slice(0, 24).map((row, index) =>
        card(
          {
            ...data,
            ...row,
            ...(variations.length > 1
              ? { title: `Variation ${index + 1}` }
              : {}),
          },
          kind,
        ),
      );
      return {
        cards,
        layout: 'posts',
        title: 'Generated content',
        total: variations.length,
      };
    }
  }
  const collection = Array.isArray(payload)
    ? payload
    : [
        'posts',
        'images',
        'videos',
        'articles',
        'music',
        'avatars',
        'items',
        'assets',
        'characters',
      ]
        .map((key) => data[key])
        .find(Array.isArray);
  const rows =
    collection ??
    (Object.keys(data).length ? [data.post ?? data.article ?? data] : []);
  const cards = rows
    .slice(0, 24)
    .map((value) => card(record(value), kind))
    .map((item) => (FOLLOW_UP_TOOLS.has(name) ? withFollowUps(item) : item));
  const count =
    typeof data.total === 'number' && Number.isFinite(data.total)
      ? data.total
      : rows.length;
  return {
    cards,
    ...(name === 'get_job_status' && cards[0]?.isPending
      ? { isStatusCheck: true }
      : {}),
    layout: layoutFor(kind),
    title: VIEW_TITLES[name] ?? words(name),
    total: Math.max(count, rows.length),
  };
}

export function buildCardView(
  name: string,
  payload: unknown,
  actions: readonly AgentUiAction[] = [],
  input: Record<string, unknown> = {},
): McpCardView | undefined {
  if (!getMcpCardKind(name) && !isMcpCardedOperation(name)) return undefined;
  return (
    buildOwnCardView(name, payload, actions, input) ??
    buildGenericView(name, payload)
  );
}

export function withCardResult<T extends McpAppResult>(
  name: string,
  result: T,
  actions: readonly AgentUiAction[] = [],
  input: Record<string, unknown> = {},
) {
  if (result.isError || !result.structuredContent) return result;
  // Discovery answers without a `data` envelope.
  const view =
    name === 'find_tools'
      ? buildToolDiscoveryView(record(result.structuredContent))
      : buildCardView(name, result.structuredContent.data, actions, input);
  if (!view) return result;
  return {
    ...result,
    structuredContent: {
      ...result.structuredContent,
      ...(BRAND_LOGO_TOOLS.has(name)
        ? { data: withoutBrandLogos(record(result.structuredContent.data)) }
        : {}),
      genfeedCards: view,
    },
  };
}
