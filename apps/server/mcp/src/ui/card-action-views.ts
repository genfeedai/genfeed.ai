import {
  APP_ROUTES,
  BRIEF_EDIT_LABEL,
  BRIEF_GENERATE_ONE_LABEL,
  BRIEF_GENERATE_VERSIONS_LABEL,
  BRIEF_PLAN_VIDEO_LABEL,
  buildBriefEditPrompt,
  buildBriefGenerateOnePrompt,
  buildBriefGenerateVersionsPrompt,
  buildBriefPlanPrompt,
  buildOnBrandLine,
  buildResultFollowUps,
  buildVersionsMorePrompt,
  buildWhatWorkedAnalyzePrompt,
  buildWhatWorkedReferencePrompt,
  isBriefId,
  VERSIONS_MORE_LABEL,
  WHAT_WORKED_ANALYZE_LABEL,
  WHAT_WORKED_CONTINUE_WITHOUT_LABEL,
  WHAT_WORKED_CONTINUE_WITHOUT_PROMPT,
  WHAT_WORKED_REFERENCE_LABEL,
} from '@genfeedai/contracts/constants';
import type {
  AgentBriefCardAction,
  AgentCompletionSummaryCardAction,
  AgentOAuthConnectCardAction,
  AgentPostListCardAction,
  AgentReviewGateCardAction,
  AgentStudioProjectCardAction,
  AgentSummaryItem,
  AgentUiAction,
  AgentUiActionCta,
  AgentVersionsCardAction,
  AgentWhatWorkedCardAction,
  AgentWhatWorkedItem,
} from '@genfeedai/contracts/interfaces';
import {
  multipleBadge,
  viewsBadge,
} from '@genfeedai/helpers/analytics/outlier-badges.helper';
import {
  formatCompactNumber,
  formatOutlierMultiple,
} from '@genfeedai/helpers/formatting/format/format.helper';
import { getPublicAppUrl } from '@mcp/mcp/setup-page';
import { workflowReview } from '@mcp/services/mcp-workflow-review.util';
import type {
  McpCard,
  McpCardFact,
  McpCardMetric,
  McpCardPost,
  McpCardReread,
  McpCardStatTone,
  McpCardView,
} from '@mcp/shared/interfaces/mcp-app.interface';
import {
  approvalButtons,
  channelLabel,
  chips,
  fact,
  formatAmount,
  record,
  safeCardUrl,
  single,
  summaryCard,
  text,
  words,
} from '@mcp/ui/card-fields';
import { buildCardStoryboard } from '@mcp/ui/card-storyboard';

/**
 * The in-app agent answers with `AgentUiAction` cards; MCP answers with
 * `McpCardView`. These builders read the card the API already built for the
 * app and show it as the MCP card, so a tool shows the same content in both
 * places. A result the API gave no card for shows the plain view of its data.
 */

/** Tools whose MCP card is the in-app card of the same call. */
const ACTION_CARD_TOOLS: ReadonlySet<string> = new Set([
  'analyze_performance',
  'cancel_visual_code_project',
  'connect_social_account',
  'export_visual_code_project',
  'generate_visual_code',
  'get_analytics',
  'get_clip_context',
  'get_content_analytics',
  'get_editor_project',
  'get_news',
  'get_review_queue',
  'get_trends',
  'get_video_analytics',
  'get_visual_code_project',
  'get_what_worked',
  'initiate_oauth_connect',
  'open_in_editor',
  'propose_brief',
  'retry_visual_code_project',
  'revise_visual_code_project',
  'run_clipper',
  'show_versions',
  'start_editor_render',
  'start_storyboard_long_form',
  'start_storyboard_slideshow',
  'start_storyboard_video',
  'storyboard_long_form',
  'storyboard_slideshow',
  'storyboard_video',
]);

/** Tools whose run lists shots with lengths and frames to review. */
const STORYBOARD_VIDEO_TOOLS: ReadonlySet<string> = new Set([
  'start_storyboard_video',
  'storyboard_video',
]);

/** Tools whose card reads the run in the tool's own data. */
const WORKFLOW_RUN_TOOLS: ReadonlySet<string> = new Set([
  'execute_workflow',
  'get_workflow_run',
]);

/**
 * The cards ride on the result's `_meta` from the API client to the card
 * layer, which takes them off again: they reach the view, not the host.
 */
const CARD_ACTIONS_META_KEY = 'genfeed/uiActions';

export function withCardActions<T extends object>(
  result: T,
  name: string,
  actions: readonly AgentUiAction[] | undefined,
): T {
  if (!actions?.length || !ACTION_CARD_TOOLS.has(name)) return result;
  const meta = record((result as { _meta?: unknown })._meta);
  return { ...result, _meta: { ...meta, [CARD_ACTIONS_META_KEY]: actions } };
}

export function takeCardActions<T extends object>(
  result: T,
): { actions: AgentUiAction[]; result: T } {
  const meta = record((result as { _meta?: unknown })._meta);
  const actions = meta[CARD_ACTIONS_META_KEY];
  // A result with no cards on it passes through untouched.
  if (!Array.isArray(actions)) return { actions: [], result };
  const { [CARD_ACTIONS_META_KEY]: _taken, ...rest } = meta;
  const { _meta: _own, ...bare } = result as T & { _meta?: unknown };
  return {
    actions: actions as AgentUiAction[],
    result: (Object.keys(rest).length ? { ...bare, _meta: rest } : bare) as T,
  };
}

/**
 * The card layer is told the tool names a card; every other tool is unchanged.
 */
export function hasActionCardView(name: string): boolean {
  return ACTION_CARD_TOOLS.has(name) || WORKFLOW_RUN_TOOLS.has(name);
}

/** A link in the app: an absolute URL as given, an app path on the app origin. */
function appLink(href: string | undefined): string | undefined {
  if (!href) return undefined;
  if (href.startsWith('/') && !href.startsWith('//')) {
    return safeCardUrl(`${getPublicAppUrl()}${href}`);
  }
  return safeCardUrl(href);
}

function linkOf(cta: AgentUiActionCta | undefined): Partial<McpCard> {
  const url = appLink(cta?.href);
  return url ? { linkLabel: cta?.label, url } : {};
}

const PROJECT_APP_LABELS = {
  clipper: { name: 'Clipper', parts: 'Clips' },
  editor: { name: 'Editor', parts: 'Timeline' },
  motion: { name: 'Motion', parts: 'Scenes' },
  storyboard: { name: 'Storyboard', parts: 'Scenes' },
} as const;

/** A Clipper, Editor, Motion or Storyboard project, with the link that opens it. */
function projectCard(action: AgentStudioProjectCardAction): McpCard {
  const app = PROJECT_APP_LABELS[action.app];
  const previews = (action.previews ?? []).slice(0, 24);
  const facts: McpCardFact[] = [
    ...fact('Contains', (action.facts ?? []).join(' · ')),
    ...(action.projectState === 'running' && action.progress !== undefined
      ? fact('Progress', `${action.progress}%`)
      : []),
    ...(previews.length
      ? [
          {
            items: previews.map((preview) => ({
              label:
                [
                  preview.caption,
                  preview.durationSeconds === undefined
                    ? ''
                    : `${Math.round(preview.durationSeconds)}s`,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Untitled',
              ...(preview.media ? { status: 'completed' } : {}),
            })),
            label: app.parts,
            value: `${previews.length}`,
          },
        ]
      : []),
  ];
  const url = appLink(action.openHref);
  return summaryCard(action.title, facts, {
    description: (action.description ?? '').slice(0, 4000),
    id: action.id,
    status: words(action.projectState),
    ...(url ? { linkLabel: `Open in ${app.name}`, url } : {}),
  });
}

/** The figure and its change, the way the app's snapshot card shows them. */
function snapshotMetrics(value: unknown): McpCardMetric[] {
  const items = Array.isArray(record(value).items)
    ? (record(value).items as unknown[])
    : [];
  return items.flatMap((entry, index) => {
    const item = record(entry);
    const label = text(item, 'label');
    const amount = item.value;
    if (!label || typeof amount !== 'number' || !Number.isFinite(amount)) {
      return [];
    }
    const decimals =
      typeof item.decimals === 'number' && item.decimals >= 0
        ? Math.min(4, item.decimals)
        : 2;
    const shown = `${new Intl.NumberFormat('en-US', {
      maximumFractionDigits: decimals,
    }).format(amount)}${text(item, 'suffix')}`;
    const change = item.change;
    const trend =
      typeof change === 'number' && Number.isFinite(change)
        ? {
            direction:
              change > 0
                ? ('up' as const)
                : change < 0
                  ? ('down' as const)
                  : ('flat' as const),
            label: `${formatAmount(Math.abs(change))}%`,
          }
        : undefined;
    return [{ isPrimary: index === 0, label, trend, value: shown }];
  });
}

/** One story or post a summary lists, as a row. */
function listedItem(item: AgentSummaryItem): McpCardPost {
  const coverUrl = safeCardUrl(item.imageUrl ?? '');
  const url = appLink(item.href);
  return {
    ...(item.platform ? { account: { platform: item.platform } } : {}),
    ...(coverUrl ? { cover: { kind: 'image' as const, url: coverUrl } } : {}),
    ...(item.date ? { date: item.date } : {}),
    details: item.details ?? [],
    id: item.id,
    stats: [],
    text: item.title,
    ...(url ? { linkLabel: `Open ${item.title.slice(0, 80)}`, url } : {}),
  };
}

/** A summary: what was read in a sentence, then what was found as rows. */
function summaryActionCard(action: AgentCompletionSummaryCardAction): McpCard {
  const bullets = (action.outcomeBullets ?? []).map((line) => `• ${line}`);
  return summaryCard(action.title, [], {
    description: [action.summaryText, ...bullets]
      .filter(Boolean)
      .join('\n')
      .slice(0, 4000),
    id: action.id,
    ...(action.items?.length ? { posts: action.items.map(listedItem) } : {}),
    ...linkOf(action.primaryCta),
  });
}

/** One platform to connect, with the authorization link the API started. */
function oauthCards(action: AgentOAuthConnectCardAction): McpCard[] {
  const platforms = action.platform
    ? [action.platform]
    : (action.platforms ?? []);
  const cta = action.ctas?.find((candidate) => candidate.href);
  if (platforms.length <= 1) {
    const platform = platforms[0] ?? '';
    return [
      summaryCard(action.title, [], {
        description: (action.description ?? '').slice(0, 4000),
        id: action.id,
        platform,
        ...linkOf(cta),
      }),
    ];
  }
  return [
    summaryCard(
      action.title,
      [
        {
          items: platforms.map((platform) => ({
            label: channelLabel(platform),
            platform,
          })),
          label: 'Channels',
          value: platforms.map((platform) => channelLabel(platform)).join(', '),
        },
      ],
      {
        description: (action.description ?? '').slice(0, 4000),
        id: action.id,
        ...linkOf(cta),
      },
    ),
  ];
}

/** The post's own Library file, or the platform's cover picture of it. */
function postCover(item: AgentWhatWorkedItem): McpCardPost['cover'] {
  const url = safeCardUrl(item.media?.url ?? item.coverUrl ?? '');
  return url ? { kind: item.media?.kind ?? 'image', url } : undefined;
}

/** The app's colour for a number, or none when it does not stand out. */
function standOut(
  variant: 'info' | 'secondary' | 'success',
): McpCardStatTone | undefined {
  return variant === 'secondary' ? undefined : variant;
}

/**
 * How often a post was seen, in the platform's own terms. X counts views for
 * video only, so a text post there has impressions; they are never called views.
 */
function reachStat({
  impressions,
  views,
}: AgentWhatWorkedItem): McpCardPost['stats'] {
  if (!views && impressions) {
    return [{ label: 'impressions', value: formatCompactNumber(impressions) }];
  }
  if (views === undefined) return [];
  const { value, variant } = viewsBadge(views);
  const tone = standOut(variant);
  return [
    { label: views === 1 ? 'view' : 'views', ...(tone ? { tone } : {}), value },
  ];
}

/** The numbers a post has, in reading order. One the platform did not report is left out. */
function postStats(item: AgentWhatWorkedItem): McpCardPost['stats'] {
  const isRepost = item.platform.toLowerCase() === 'twitter';
  const counts: [string, number | undefined][] = [
    ['like', item.likes],
    ['comment', item.comments],
    [isRepost ? 'repost' : 'share', item.shares],
    ['save', item.saves],
  ];
  return [
    ...reachStat(item),
    ...counts.flatMap(([label, value]) =>
      value === undefined
        ? []
        : [
            {
              label: value === 1 ? label : `${label}s`,
              value: formatCompactNumber(value),
            },
          ],
    ),
    ...(item.averageWatchSeconds === undefined
      ? []
      : [
          {
            label: 'average watch',
            value: `${Math.round(item.averageWatchSeconds)}s`,
          },
        ]),
  ];
}

/** A post as a row: who posted it, its text, picture, numbers and link. */
function listedPost(item: AgentWhatWorkedItem): McpCardPost {
  const cover = postCover(item);
  const url = safeCardUrl(item.url ?? '');
  const multiple =
    item.multiple === undefined ? undefined : multipleBadge(item.multiple);
  const tone = multiple && standOut(multiple.variant);
  const who = item.author?.name || item.author?.handle;
  return {
    account: { ...item.author, platform: item.platform },
    ...(cover ? { cover } : {}),
    ...(item.postedAt ? { date: item.postedAt } : {}),
    id: item.id,
    ...(multiple
      ? { multiple: { ...(tone ? { tone } : {}), value: multiple.value } }
      : {}),
    stats: postStats(item),
    text: item.title,
    ...(url
      ? {
          linkLabel: `Open ${who ? `the post by ${who}` : 'the post'} on ${channelLabel(item.platform)}`,
          url,
        }
      : {}),
  };
}

/** Posts with their numbers in one card, then the topics and openings around them. */
function postListCard(action: AgentPostListCardAction): McpCard {
  const openings = (action.openings ?? []).map(
    ({ creatorCount, formula, multiple }) =>
      `${formula} (${creatorCount} creators, ${formatOutlierMultiple(multiple)} their usual views)`,
  );
  return summaryCard(
    action.title,
    [
      ...chips(
        'Topics now',
        (action.topics ?? []).map(({ label }) => label),
      ),
      ...fact('Openings that work', openings.join('\n')),
    ],
    {
      description:
        (action.posts.length ? action.description : action.emptyText) ?? '',
      id: action.id,
      posts: action.posts.map(listedPost),
      ...linkOf(action.primaryCta),
    },
  );
}

/**
 * What worked: the brand's best posts, then the strongest ones of other
 * creators under their own heading. "Use as reference" and "Analyze" on each
 * row send the same prompts the app's card sends. With nothing to show, the
 * card says so and offers to carry on without a reference.
 */
function whatWorkedCard(action: AgentWhatWorkedCardAction): McpCard {
  if (action.items.length === 0) {
    return summaryCard('Nothing to learn from yet', [], {
      actions: [
        {
          kind: 'follow_up',
          label: WHAT_WORKED_CONTINUE_WITHOUT_LABEL,
          prompt: WHAT_WORKED_CONTINUE_WITHOUT_PROMPT,
        },
      ],
      description: `None of your posts in the last ${action.periodDays} days match, and no other creator's post does either.`,
      id: action.id,
    });
  }
  const platform = action.platform
    ? ` on ${channelLabel(action.platform)}`
    : '';
  return summaryCard(`What worked${platform}`, [], {
    description: 'Pick one as the reference for what comes next.',
    id: action.id,
    posts: action.items.map((item): McpCardPost => {
      const pick = { id: item.id, source: item.source };
      return {
        ...listedPost(item),
        actions: [
          {
            label: WHAT_WORKED_REFERENCE_LABEL,
            prompt: buildWhatWorkedReferencePrompt(pick),
          },
          {
            label: WHAT_WORKED_ANALYZE_LABEL,
            prompt: buildWhatWorkedAnalyzePrompt(pick),
          },
        ].flatMap(({ label, prompt }) =>
          prompt
            ? [
                {
                  isIndependent: true as const,
                  kind: 'follow_up' as const,
                  label,
                  prompt,
                },
              ]
            : [],
        ),
        group:
          item.source === 'own'
            ? `Your best posts, last ${action.periodDays} days`
            : 'Other creators, far above their usual views',
        id: `${item.source}-${item.id}`,
      };
    }),
  });
}

/** Workflow runs waiting for a decision. The review page takes it, not the card. */
function reviewGateCard(action: AgentReviewGateCardAction): McpCard[] {
  const items = action.items ?? [];
  if (!items.length) return [];
  const url = appLink(APP_ROUTES.PUBLISHING.APPROVALS);
  return [
    summaryCard('Workflows waiting for you', [], {
      description: 'Each run stops here until someone approves or rejects it.',
      id: action.id,
      posts: items.map((item): McpCardPost => {
        const coverUrl = safeCardUrl(item.previewUrl ?? '');
        return {
          ...(coverUrl
            ? { cover: { kind: 'image' as const, url: coverUrl } }
            : {}),
          details: item.type ? [item.type] : [],
          id: item.id,
          stats: [],
          text: item.title ?? 'Workflow review',
        };
      }),
      ...(url ? { linkLabel: 'Open reviews', url } : {}),
    }),
  ];
}

/** The brief as the bar shows it: scenes as the prompt, the rest as one line. */
function briefComposer(action: AgentBriefCardAction): McpCard['composer'] {
  if (!isBriefId(action.briefId)) return undefined;
  const scenes = action.scenes.map((scene) =>
    [
      scene.title,
      scene.durationSeconds === undefined ? '' : `(${scene.durationSeconds}s)`,
      scene.description ?? '',
    ]
      .filter(Boolean)
      .join(' ')
      .trim(),
  );
  return {
    ...(action.aspect ? { aspect: action.aspect } : {}),
    briefId: action.briefId,
    context: [
      `Hook: ${action.hook}`,
      `${action.scenes.length} ${action.scenes.length === 1 ? 'scene' : 'scenes'}`,
      action.kitRevision === undefined
        ? 'No approved brand kit yet'
        : `Brand kit revision ${action.kitRevision}`,
      ...(action.style ? [`Style: ${action.style}`] : []),
    ].join(' · '),
    format: action.format,
    ...(action.lengthSeconds === undefined
      ? {}
      : { lengthSeconds: action.lengthSeconds }),
    models: [],
    prompt: scenes.filter(Boolean).join('\n') || action.hook,
    versionCount: action.versionCount,
  };
}

/**
 * The brief before generation. The bar sends the generate request itself, so
 * only the quiet buttons stay; a brief with an unusable id keeps the old
 * summary and its buttons.
 */
function briefCards(action: AgentBriefCardAction): McpCard[] {
  const composer = briefComposer(action);
  const generate = buildBriefGenerateVersionsPrompt(
    action.briefId,
    action.versionCount,
  );
  const one = buildBriefGenerateOnePrompt(action.briefId);
  const edit = buildBriefEditPrompt(action.briefId);
  // More than one scene may be more than one clip: offer the shot plan.
  const plan =
    action.format === 'video' && action.scenes.length > 1
      ? buildBriefPlanPrompt(action.briefId)
      : '';
  const actions = [
    ...(!composer && generate && action.versionCount > 1
      ? [
          {
            kind: 'follow_up' as const,
            label: `${BRIEF_GENERATE_VERSIONS_LABEL} (${action.versionCount})`,
            prompt: generate,
          },
        ]
      : []),
    ...(!composer && one
      ? [
          {
            kind: 'follow_up' as const,
            label: BRIEF_GENERATE_ONE_LABEL,
            prompt: one,
          },
        ]
      : []),
    ...(plan
      ? [
          {
            kind: 'follow_up' as const,
            label: BRIEF_PLAN_VIDEO_LABEL,
            prompt: plan,
          },
        ]
      : []),
    ...(edit
      ? [
          {
            kind: 'follow_up' as const,
            label: BRIEF_EDIT_LABEL,
            prompt: edit,
          },
        ]
      : []),
  ];
  const reference = fact(
    'Reference',
    action.reference
      ? `${action.reference.title ?? action.reference.id} (${action.reference.source === 'own' ? 'your post' : 'outlier'})`
      : '',
  );
  const rules = fact('Brand rules', action.brandRules.join('; '));
  return [
    {
      ...summaryCard(
        action.title,
        composer
          ? [...reference, ...rules]
          : [
              ...fact('Hook', action.hook),
              ...fact('Format', action.format),
              ...fact(
                'Length',
                action.lengthSeconds === undefined
                  ? ''
                  : `${action.lengthSeconds}s`,
              ),
              ...fact('Aspect ratio', action.aspect),
              ...action.scenes.flatMap((scene, index) =>
                fact(
                  `Scene ${index + 1}`,
                  [
                    scene.title,
                    scene.durationSeconds === undefined
                      ? ''
                      : `${scene.durationSeconds}s`,
                    scene.description ?? '',
                  ]
                    .filter(Boolean)
                    .join(' · '),
                ),
              ),
              ...reference,
              ...fact(
                'Brand kit',
                action.kitRevision === undefined
                  ? 'No approved kit yet'
                  : `Revision ${action.kitRevision}`,
              ),
              ...rules,
            ],
        {
          actions,
          description: composer
            ? ''
            : 'Nothing is generated until you pick a button.',
          id: action.id,
        },
      ),
      ...(composer ? { composer } : {}),
    },
  ];
}

const ON_BRAND_PREFIX_PATTERN = /^On brand:\s*/;

/** The on-brand sentence without its lead-in: the row's label already says it. */
function onBrandDetail(
  onBrand: AgentVersionsCardAction['versions'][number]['onBrand'],
): string {
  const line = buildOnBrandLine(onBrand).replace(ON_BRAND_PREFIX_PATTERN, '');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/**
 * One media card per version. Pending tiles reconcile their asset through
 * the same status reader as a generation result; only ready media has actions.
 */
function versionsCards(action: AgentVersionsCardAction): McpCard[] {
  const tiles = action.versions.map((version) => {
    const followUps = buildResultFollowUps(version.assetKind, version.assetId);
    const shown = version.status === 'ready' ? followUps : [];
    const url = safeCardUrl(version.url ?? '');
    const isPending =
      version.status === 'processing' || (version.status === 'ready' && !url);
    return summaryCard(
      version.label,
      [
        ...fact(
          'Status',
          version.status === 'ready'
            ? 'Ready'
            : version.status === 'failed'
              ? (version.reason ?? 'Failed')
              : 'Generating',
        ),
        ...fact('Round', String(version.round)),
        ...fact('On brand', onBrandDetail(version.onBrand)),
      ],
      {
        kind: version.assetKind,
        status: version.status,
        isPending,
        stage:
          version.status === 'ready' && !url ? 'Loading preview' : undefined,
        // Round and on-brand are the key-value rows above; only a failure's
        // reason is left to say in words.
        description: version.reason ?? '',
        actions: shown.map((followUp) => ({
          kind: 'follow_up' as const,
          label: followUp.label,
          prompt: followUp.prompt,
        })),
        id: version.assetId,
        ...(url ? { linkLabel: 'Open', url } : {}),
      },
    );
  });
  const more = buildVersionsMorePrompt(action.briefId, action.rounds + 1);
  return [
    ...tiles,
    ...(more
      ? [
          summaryCard('More versions', [], {
            actions: [
              {
                kind: 'follow_up' as const,
                label: VERSIONS_MORE_LABEL,
                prompt: more,
              },
            ],
            id: `${action.id}-more`,
          }),
        ]
      : []),
  ];
}

function cardOf(action: AgentUiAction): McpCard[] {
  switch (action.type) {
    case 'analytics_snapshot_card':
      return [
        summaryCard(action.title, [], {
          description: (action.description ?? '').slice(0, 4000),
          id: action.id,
          metrics: snapshotMetrics(action.metrics),
          ...linkOf(action.ctas?.find((cta) => cta.href)),
        }),
      ];
    case 'completion_summary_card':
      return [summaryActionCard(action)];
    case 'oauth_connect_card':
      return oauthCards(action);
    case 'studio_project_card':
      return [projectCard(action)];
    case 'review_gate_card':
      return reviewGateCard(action);
    case 'post_list_card':
      return [postListCard(action)];
    case 'what_worked_card':
      return [whatWorkedCard(action)];
    case 'brief_card':
      return briefCards(action);
    case 'versions_card':
      return versionsCards(action);
    default:
      return [];
  }
}

const VIEW_TITLES: Readonly<Record<string, string>> = {
  analyze_performance: 'Performance',
  connect_social_account: 'Connect an account',
  get_analytics: 'Analytics',
  get_content_analytics: 'Analytics',
  get_news: 'News',
  get_review_queue: 'Reviews',
  get_trends: 'Trends',
  get_video_analytics: 'Video analytics',
  get_what_worked: 'What worked',
  initiate_oauth_connect: 'Connect an account',
  propose_brief: 'Brief',
  show_versions: 'Versions',
};

/** List cards whose pictures are signed links, by the read that signs them. */
const REREAD_ACTIONS: Readonly<Record<string, McpCardReread['action']>> = {
  analyze_performance: 'performance',
  get_what_worked: 'worked',
};

/** Runs of a workflow, read from the run the API returned. */
export function buildWorkflowRunView(
  data: Record<string, unknown>,
  review = workflowReview(record(data.run).id ? data.run : data),
  canAnswer = false,
): McpCardView | undefined {
  const run = record(data.run).id ? record(data.run) : data;
  const id = text(run, 'id', 'executionId', 'runId');
  if (!id) return undefined;
  const status = text(run, 'status');
  const progress =
    typeof run.progress === 'number' && Number.isFinite(run.progress)
      ? Math.round(Math.min(100, Math.max(0, run.progress)))
      : undefined;
  const durationMs =
    typeof run.durationMs === 'number' && Number.isFinite(run.durationMs)
      ? run.durationMs
      : undefined;
  const workflowId = text(run, 'workflowId');
  const url = workflowId
    ? appLink(
        `${APP_ROUTES.AUTOMATION.WORKFLOWS}/${encodeURIComponent(workflowId)}`,
      )
    : appLink(APP_ROUTES.AUTOMATION.WORKFLOWS);
  return single(
    'Workflow run',
    summaryCard(
      'Workflow run',
      [
        ...(review?.facts ?? []),
        ...(review
          ? fact('Approval', 'Resumes this run and may spend credits.')
          : []),
        ...fact('Trigger', words(text(run, 'trigger'))),
        ...(progress === undefined ? [] : fact('Progress', `${progress}%`)),
        ...(durationMs === undefined
          ? []
          : fact('Took', `${formatAmount(Math.round(durationMs / 1000))}s`)),
        ...fact('Started', text(run, 'startedAt', 'createdAt')),
      ],
      {
        date: text(run, 'completedAt', 'startedAt', 'createdAt'),
        description: text(run, 'error').slice(0, 4000),
        id,
        status: words(status),
        ...(review
          ? {
              title: 'Review workflow run',
              status: 'Needs review',
              description: review.caption,
              media: review.media,
              ...approvalButtons(
                review.approvalId,
                canAnswer,
                false,
                'Approve',
                'Reject',
              ),
            }
          : {}),
        ...(url ? { linkLabel: 'Open workflow', url } : {}),
      },
    ),
  );
}

/**
 * The MCP card of a tool the app shows as a card: the cards the API returned
 * with the result, or the workflow run the result holds. Undefined when the
 * result has nothing to show.
 */
export function buildActionCardView(
  name: string,
  data: Record<string, unknown>,
  actions: readonly AgentUiAction[],
  { organization: _organization, ...input }: Record<string, unknown> = {},
): McpCardView | undefined {
  if (WORKFLOW_RUN_TOOLS.has(name)) return buildWorkflowRunView(data);
  const action = REREAD_ACTIONS[name];
  const storyboard = STORYBOARD_VIDEO_TOOLS.has(name)
    ? buildCardStoryboard(data)
    : undefined;
  const cards = actions
    .flatMap((action) =>
      // The frames replace the text list of shots the project card draws.
      storyboard && action.type === 'studio_project_card'
        ? [{ ...projectCard(action), facts: [], storyboard }]
        : cardOf(action),
    )
    .slice(0, 24)
    .map((card) =>
      action && card.posts?.length
        ? { ...card, reread: { action, input } }
        : card,
    );
  if (cards.length === 0) return undefined;
  const hasProject = actions.some(
    (action) => action.type === 'studio_project_card',
  );
  return {
    cards,
    isCountHidden: true,
    layout: actions.some((action) => action.type === 'versions_card')
      ? 'versions'
      : 'cards',
    title: storyboard
      ? 'Storyboard'
      : hasProject
        ? 'Project'
        : (VIEW_TITLES[name] ?? words(name)),
    total: cards.length,
  };
}
