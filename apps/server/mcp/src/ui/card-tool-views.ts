import {
  MCP_CREDIT_COST_META_KEY,
  MCP_MUTATION_POLICY_META_KEY,
  MCP_TOOLSET_META_KEY,
} from '@genfeedai/actions';
import type {
  McpCard,
  McpCardFact,
  McpCardModel,
  McpCardView,
} from '@mcp/shared/interfaces/mcp-app.interface';
import { brandLogoUrl } from '@mcp/ui/card-account-views';
import {
  accountOf,
  channelLabel,
  chips,
  fact,
  formatAmount,
  list,
  metric,
  percentMetric,
  record,
  rows,
  safeCardUrl,
  single,
  size,
  summaryCard,
  text,
  vocabularyFacts,
  words,
} from '@mcp/ui/card-fields';
import {
  buildAssetMoveView,
  buildAssetRemovalView,
  buildPostEditView,
  buildPostRemovalView,
} from '@mcp/ui/card-removal-views';
import {
  buildVisualCodeCatalogView,
  buildVisualCodeQuoteView,
} from '@mcp/ui/card-visual-code-views';
import {
  buildActivityView,
  buildBrandCompletenessView,
  buildBrandContextView,
} from '@mcp/ui/card-workspace-views';

/**
 * Card views for the tools that answer with settings, plans or receipts
 * rather than content: generation options and settings, prompt enhancement,
 * Turbo runs, repurposing, campaigns, brand onboarding, uploads and tool
 * discovery. Every builder reads the tool's own payload and shows it the way
 * a person reads it; identifiers stay in the structured data for the agent.
 */

function onOff(value: unknown): string {
  if (value === true) return 'On';
  if (value === false) return 'Off';
  return 'Inherited';
}

const ENHANCEMENT_SOURCES: Readonly<Record<string, string>> = {
  brand: 'This brand',
  default: 'Default',
  organization: 'Organization',
  request: 'This request',
};

/** Prompt enhancement as one status line: on or off, and who decided it. */
function enhancementFact(settings: Record<string, unknown>): McpCardFact[] {
  if (typeof settings.isEnabled !== 'boolean') return [];
  return [
    {
      label: 'Prompt enhancement',
      status: settings.isEnabled ? 'active' : 'planned',
      value: settings.isEnabled ? 'On' : 'Off',
    },
    ...fact('Set by', ENHANCEMENT_SOURCES[text(settings, 'source')] ?? ''),
  ];
}

const FORMAT_NOUNS: Readonly<Record<string, string>> = {
  'image-edit': 'image edit',
};

/** The models of the quoted format, each with the message that picks it. */
function modelChoices(
  models: readonly Record<string, unknown>[],
  format: string,
  currentKey: string,
): McpCardModel[] {
  return models.flatMap((row) => {
    const key = text(row, 'key');
    const type = text(row, 'type');
    if (!key || key === currentKey || (format && type !== format)) return [];
    const label = text(row, 'label') || key;
    const noun = FORMAT_NOUNS[type] ?? type;
    return [
      {
        key,
        label,
        prompt: `Use ${label} (${key})${noun ? ` for this ${noun}` : ''} and show me the new estimate. Do not generate anything yet.`,
        type,
      },
    ];
  });
}

/**
 * `get_generation_options`: the quoted generation, led by what the model makes.
 * The facts repeat it in words for clients that render text only.
 */
function buildGenerationOptionsView(
  data: Record<string, unknown>,
  input: Record<string, unknown>,
): McpCardView {
  const models = rows(data.models);
  const cost = record(data.cost);
  const estimate = record(cost.estimate);
  const isUnavailable = text(estimate, 'status') === 'unavailable';
  const modelKey = text(estimate, 'modelKey') || text(input, 'modelKey');
  const model = models.find((model) => text(model, 'key') === modelKey);
  const modelLabel = (model && text(model, 'label')) || modelKey;
  const format = text(input, 'type');
  const duration =
    typeof input.duration === 'number' &&
    Number.isFinite(input.duration) &&
    input.duration > 0
      ? input.duration
      : undefined;
  const settings = record(data.settings);
  const { credits } = estimate;
  const { balance } = cost;
  const card = summaryCard(
    'Generation summary',
    [
      ...fact('Model', modelLabel || 'Not selected'),
      ...fact('Format', words(format)),
      ...(duration ? fact('Length', `${duration}s`) : []),
      ...fact('Aspect ratio', text(input, 'aspectRatio')),
      ...(estimate.provider === 'heygen' &&
      typeof estimate.providerEstimateUsd === 'number'
        ? [
            ...fact('HeyGen estimate', `USD ${estimate.providerEstimateUsd}`),
            ...fact(
              'Billing',
              estimate.billingMode === 'byok'
                ? 'HeyGen account (BYOK)'
                : 'Genfeed credits',
            ),
            ...fact('Resolution', estimate.resolution),
          ]
        : []),
      ...(isUnavailable
        ? [
            {
              label: 'Estimate',
              status: 'needs_attention',
              value: 'Unavailable',
            },
          ]
        : []),
      ...enhancementFact(settings).filter((fact) => fact.label !== 'Set by'),
    ],
    {
      description: [
        isUnavailable
          ? text(estimate, 'unavailableDetail') ||
            words(text(estimate, 'unavailableReason'))
          : '',
        text(estimate, 'billingBasis'),
      ]
        .filter(Boolean)
        .join('\n'),
      generation: {
        aspectRatio: text(input, 'aspectRatio') || undefined,
        choices: modelChoices(models, format, modelKey),
        durationSeconds: duration,
        format,
        isAutoPick: estimate.isAutoPick === true,
        isEnhanced:
          typeof settings.isEnabled === 'boolean'
            ? settings.isEnabled
            : undefined,
        model: modelKey ? { key: modelKey, label: modelLabel } : undefined,
        samples: rows(data.samples).flatMap((sample) => {
          const url = safeCardUrl(text(sample, 'url'));
          const kind = text(sample, 'kind');
          return url && (kind === 'image' || kind === 'video')
            ? [
                {
                  id: text(sample, 'id'),
                  kind,
                  thumbnailUrl: safeCardUrl(text(sample, 'thumbnailUrl')),
                  url,
                },
              ]
            : [];
        }),
      },
      id: 'generation-options',
      metrics: [
        ...metric('Estimated credits', credits, { isPrimary: true }),
        ...metric('Credit balance', balance),
        ...(typeof credits === 'number' &&
        typeof balance === 'number' &&
        credits > 0 &&
        credits <= balance
          ? metric('Left after', balance - credits)
          : []),
      ],
      ...(typeof credits === 'number' &&
      typeof balance === 'number' &&
      credits > balance
        ? {
            issues: [
              {
                message: `${formatAmount(credits - balance)} more credits are needed to run this.`,
                severity: 'warning' as const,
              },
            ],
          }
        : {}),
    },
  );
  return single('Generation summary', card);
}

/** `set_generation_settings`: the effective setting after the change. */
function buildGenerationSettingsView(
  data: Record<string, unknown>,
): McpCardView {
  return single(
    'Generation settings',
    summaryCard(
      'Generation settings',
      [
        ...enhancementFact(data),
        ...('organizationEnabled' in data
          ? fact('Organization', onOff(data.organizationEnabled))
          : []),
        ...('brandEnabled' in data
          ? fact('Brand', onOff(data.brandEnabled))
          : []),
      ],
      { id: text(data, 'brandId') || 'generation-settings' },
    ),
  );
}

const BRAND_MODES: Readonly<Record<string, string>> = {
  approved_brand: 'Approved brand',
  provisional_brand: 'Provisional brand',
  raw: 'Prompt as typed',
};

/** `enhance_prompt`: the rewritten prompt first, the original beneath it. */
function buildEnhancePromptView(data: Record<string, unknown>): McpCardView {
  const receipt = record(data.generationHarness);
  const enhanced = text(data, 'prompt') || text(receipt, 'enhancedPrompt');
  const original = text(receipt, 'originalPrompt');
  const isFailed = receipt.isEnhancementFailed === true;
  const status = isFailed
    ? 'failed'
    : text(receipt, 'status') === 'applied'
      ? 'completed'
      : 'skipped';
  const packs = rows(receipt.appliedPacks).length;
  return single(
    'Enhanced prompt',
    summaryCard(
      'Enhanced prompt',
      [
        ...(original && original !== enhanced
          ? fact('Original', original.slice(0, 600))
          : []),
        ...vocabularyFacts(receipt),
        ...fact('Brand', BRAND_MODES[text(receipt, 'brandMode')] ?? ''),
        ...(packs ? fact('Skill packs', `${packs} applied`) : []),
        ...fact('Avoid', text(receipt, 'negativePrompt').slice(0, 300)),
      ],
      {
        description: enhanced.slice(0, 4000),
        id: text(receipt, 'brandedGenerationReceiptId') || 'enhanced-prompt',
        status,
      },
    ),
  );
}

/** `generate_turbo_content`: the batch that was queued and what it costs. */
function buildTurboRunView(data: Record<string, unknown>): McpCardView {
  return single(
    'Turbo run',
    summaryCard('Turbo run', [], {
      description: text(data, 'message'),
      id: text(data, 'turboRunId'),
      metrics: [
        ...metric('Items', data.totalCount, { isPrimary: true }),
        ...metric('Estimated credits', data.estimatedCredits),
      ],
      status: text(data, 'status') || 'running',
    }),
  );
}

const REPURPOSE_MODES: Readonly<Record<string, string>> = {
  agent: 'Rewritten by the agent',
  deterministic: 'Adapted to the channel rules',
};

/** `repurpose_post`: the new draft's channel and every change made to fit it. */
function buildRepurposeView(data: Record<string, unknown>): McpCardView {
  const platform = text(data, 'platform');
  const changes = rows(data.adjustments)
    .map((item) => text(item, 'message'))
    .filter(Boolean);
  return single(
    'Repurposed post',
    summaryCard(
      `Draft for ${channelLabel(platform)}`,
      [
        ...fact(
          'Method',
          REPURPOSE_MODES[text(data, 'mode')] ?? words(text(data, 'mode')),
        ),
        ...fact('Changes', changes.length ? '' : 'None, the post already fits'),
      ],
      {
        account: accountOf(data, platform),
        description: changes.map((change) => `- ${change}`).join('\n'),
        id: text(data, 'id'),
        platform,
        status: text(data, 'status') || 'draft',
      },
    ),
  );
}

const LANGUAGE_NAMES = new Intl.DisplayNames(['en'], { type: 'language' });

/** `translate_post`: one draft per saved language, and any that failed. */
function buildTranslationView(data: Record<string, unknown>): McpCardView {
  const drafts = rows(data.drafts);
  const names = (codes: string[]): string =>
    codes.map((code) => LANGUAGE_NAMES.of(code) ?? code).join(', ');
  const failed = list(data.failedLanguages).map(String);
  return single(
    'Translated post',
    summaryCard(
      `${drafts.length} translated ${drafts.length === 1 ? 'draft' : 'drafts'}`,
      [
        ...fact('Languages', names(drafts.map((row) => text(row, 'language')))),
        ...fact('Not translated', names(failed)),
      ],
      { status: 'draft' },
    ),
  );
}

function day(value: string): string {
  const time = Date.parse(value);
  return Number.isNaN(time) ? '' : new Date(time).toISOString().slice(0, 10);
}

/** One content campaign: its goal, window, audience and tone. */
function campaignCard(row: Record<string, unknown>): McpCard {
  const assets = list(row.assetIds).length;
  const start = day(text(row, 'startDate'));
  const end = day(text(row, 'endDate'));
  return summaryCard(
    text(row, 'name') || 'Campaign',
    [
      ...fact(
        'Runs',
        start && end
          ? `${start} to ${end}`
          : start
            ? `From ${start}`
            : end
              ? `Until ${end}`
              : '',
      ),
      ...fact('Audience', text(row, 'audience').slice(0, 300)),
      ...fact('Tone', text(row, 'tone').slice(0, 200)),
      ...(assets ? fact('Assets', `${assets} attached`) : []),
    ],
    {
      description: (
        text(row, 'objective') ||
        text(row, 'brief') ||
        text(row, 'creativeDirection')
      ).slice(0, 4000),
      id: text(row, 'id'),
      status: text(row, 'status'),
    },
  );
}

/** `manage_campaign`: one campaign, or the brand's campaigns. */
function buildCampaignView(payload: unknown): McpCardView {
  const campaigns = Array.isArray(payload)
    ? rows(payload)
    : text(record(payload), 'id')
      ? [record(payload)]
      : [];
  return {
    cards: campaigns.slice(0, 24).map(campaignCard),
    isCountHidden: campaigns.length === 1,
    layout: 'cards',
    title: campaigns.length === 1 ? 'Campaign' : 'Campaigns',
    total: campaigns.length,
  };
}

const BRAND_FIELD_LABELS: Readonly<Record<string, string>> = {
  cadence: 'Cadence',
  competitors: 'Competitors',
  goals: 'Goals',
  offer: 'Offer',
  platforms: 'Channels',
  toneAdjustment: 'Tone',
};

function fieldNames(value: unknown): string[] {
  return list(value).map((field) => BRAND_FIELD_LABELS[field] ?? words(field));
}

const SCAN_STATES: Readonly<Record<string, string>> = {
  failed: 'failed',
  running: 'processing',
  succeeded: 'completed',
};

/**
 * `onboard_brand`: each action answers with its own shape, so the card
 * follows the payload: a website scan, a brand created from a URL, saved
 * answers, or the finished onboarding.
 */
function buildOnboardingView(data: Record<string, unknown>): McpCardView {
  if (data.onboardingCompleted === true) {
    return single(
      'Onboarding',
      summaryCard('Onboarding complete', [], {
        description: 'The workspace is set up. Content can be generated now.',
        id: text(data, 'organizationId') || 'onboarding',
        status: 'completed',
      }),
    );
  }
  if (Array.isArray(data.answeredFields)) {
    return single(
      'Onboarding',
      summaryCard(
        'Brand answers saved',
        [
          ...chips('Answered', fieldNames(data.answeredFields)),
          ...chips('Skipped', fieldNames(data.skippedFields)),
        ],
        {
          id: text(data, 'brandId'),
          metrics: [
            ...percentMetric('Brand profile', data.completenessScore),
            ...metric('Credits earned', data.creditsEarned),
          ],
          status: 'completed',
        },
      ),
    );
  }
  if (text(data, 'scanStatus')) {
    const isFailed = text(data, 'scanStatus') === 'failed';
    return single(
      'Onboarding',
      summaryCard(
        isFailed ? 'Brand scan failed' : 'Brand created',
        [
          ...fact(
            'Revision',
            text(data, 'revisionStatus') === 'approved'
              ? 'Approved'
              : text(data, 'revisionStatus')
                ? 'Draft, review it to approve'
                : '',
          ),
          ...chips('Still missing', fieldNames(data.incompleteFields)),
        ],
        {
          description: isFailed ? words(text(data, 'errorCode')) : '',
          id: text(data, 'brandId'),
          linkLabel: 'Review brand',
          metrics: percentMetric('Brand profile', data.completenessScore),
          status: SCAN_STATES[text(data, 'scanStatus')] ?? 'processing',
          url: safeCardUrl(text(data, 'reviewUrl')),
        },
      ),
    );
  }
  const summary = record(data.summary);
  const isFailed = text(data, 'status') === 'failed';
  const colors = [
    text(summary, 'primaryColor'),
    text(summary, 'secondaryColor'),
  ].filter(Boolean);
  return single(
    'Onboarding',
    summaryCard(
      isFailed
        ? 'Website scan failed'
        : text(summary, 'name') || 'Website scan',
      [
        ...fact('Website', text(data, 'sourceUrl')),
        ...(colors.length
          ? [
              {
                items: colors.map((color) => ({ color, label: color })),
                label: 'Colors',
                value: colors.join(', '),
              },
            ]
          : []),
        ...fact('Tone', text(summary, 'tone').slice(0, 200)),
      ],
      {
        avatarUrl: brandLogoUrl(data),
        description: isFailed
          ? words(text(data, 'reason'))
          : text(summary, 'description').slice(0, 4000),
        hasAvatar: !isFailed,
        id: text(data, 'brandId') || text(data, 'sourceUrl'),
        status: isFailed ? 'failed' : 'completed',
      },
    ),
  );
}

/** `upload_media` (request): the upload slot the agent is about to fill. */
function buildUploadRequestView(data: Record<string, unknown>): McpCardView {
  const constraints = record(data.constraints);
  const seconds =
    typeof data.expiresIn === 'number' ? data.expiresIn : undefined;
  return single(
    'Upload',
    summaryCard(
      'Upload ready',
      [
        ...fact('Type', words(text(constraints, 'category'))),
        ...fact('Max size', size(constraints.maxBytes)),
        ...fact('Formats', list(constraints.acceptedExtensions).join(', ')),
        ...(seconds
          ? fact('Expires in', `${Math.max(1, Math.round(seconds / 60))} min`)
          : []),
      ],
      { id: text(data, 'assetId'), status: 'pending' },
    ),
  );
}

/**
 * `upload_media` (complete): a hosted file shows as media in the library
 * style; one still processing shows as a receipt rather than polling.
 */
function buildUploadCompleteView(
  data: Record<string, unknown>,
): McpCardView | 'media' {
  if (safeCardUrl(text(data, 'url'))) return 'media';
  return single(
    'Upload',
    summaryCard('Upload received', [], {
      description: 'The file is saved to the library and is being processed.',
      id: text(data, 'assetId'),
      status: text(data, 'status') || 'processing',
    }),
  );
}

/** A completed upload as a library media row. */
export function uploadedMediaRow(
  data: Record<string, unknown>,
): Record<string, unknown> {
  const first = rows(data.media)[0] ?? {};
  return {
    ...data,
    id: text(data, 'assetId'),
    kind: text(first, 'kind'),
    status: 'completed',
    title: 'Uploaded file',
  };
}

function toolCard(row: Record<string, unknown>): McpCard {
  const credits = row.creditCost;
  const policy = text(row, 'mutationPolicy');
  return summaryCard(
    text(row, 'title') || text(row, 'name'),
    [
      ...fact('Name', text(row, 'title') ? text(row, 'name') : ''),
      ...fact('Toolset', words(text(row, 'toolset'))),
      ...(typeof credits === 'number' && credits > 0
        ? fact('Cost', `${formatAmount(credits)} credits`)
        : []),
      ...(policy && policy !== 'direct'
        ? [
            {
              label: 'Runs',
              status: 'pending_approval',
              value: 'After approval',
            },
          ]
        : []),
    ],
    {
      description: text(row, 'description').split('\n')[0].slice(0, 600),
      id: text(row, 'name'),
    },
  );
}

/**
 * `find_tools`: its structured result has no `data` envelope. A listing or a
 * search shows the matching tools, and a lookup the one tool.
 */
export function buildToolDiscoveryView(
  content: Record<string, unknown>,
): McpCardView | undefined {
  if (Array.isArray(content.tools)) {
    const tools = rows(content.tools);
    return {
      cards: tools.slice(0, 24).map(toolCard),
      layout: 'cards',
      title: 'Tools',
      total: tools.length,
    };
  }
  const tool = record(content.tool);
  if (!text(tool, 'name')) return undefined;
  const meta = record(tool._meta);
  const connection = record(content.connection);
  const card = toolCard({
    ...tool,
    creditCost: meta[MCP_CREDIT_COST_META_KEY],
    mutationPolicy: meta[MCP_MUTATION_POLICY_META_KEY],
    toolset: text(connection, 'toolset') || meta[MCP_TOOLSET_META_KEY],
  });
  return single('Tool', {
    ...card,
    facts: [
      ...(card.facts ?? []),
      ...(typeof connection.isListed === 'boolean'
        ? [
            connection.isListed
              ? { label: 'This connection', status: 'active', value: 'Listed' }
              : {
                  label: 'This connection',
                  status: 'needs_attention',
                  value: 'Not listed',
                },
          ]
        : []),
    ],
  });
}

/** Builders keyed by the tool name that reaches the card layer. */
export function buildToolView(
  name: string,
  payload: unknown,
  input: Record<string, unknown> = {},
): McpCardView | 'media' | undefined {
  const data = record(payload);
  switch (name) {
    case 'get_generation_options':
      return buildGenerationOptionsView(data, input);
    case 'set_generation_settings':
      return buildGenerationSettingsView(data);
    case 'enhance_prompt':
      return buildEnhancePromptView(data);
    case 'generate_turbo_content':
      return buildTurboRunView(data);
    case 'repurpose_post':
      return buildRepurposeView(data);
    case 'translate_post':
      return buildTranslationView(data);
    case 'manage_campaign':
      return buildCampaignView(payload);
    case 'onboard_brand':
      return buildOnboardingView(data);
    case 'request_media_upload':
      return buildUploadRequestView(data);
    case 'complete_media_upload':
      return buildUploadCompleteView(data);
    case 'edit_published_post':
      return buildPostEditView(data);
    case 'delete_post':
      return buildPostRemovalView(data);
    case 'delete_asset':
      return buildAssetRemovalView(data);
    case 'move_library_assets':
      return buildAssetMoveView(data);
    case 'get_visual_code_catalog':
      return buildVisualCodeCatalogView(data);
    case 'quote_visual_code_generation':
      return buildVisualCodeQuoteView(data);
    case 'get_brand_completeness':
      return buildBrandCompletenessView(data);
    case 'get_brand_context':
      return buildBrandContextView(data);
    case 'get_activity':
      return buildActivityView(payload);
    default:
      return undefined;
  }
}
