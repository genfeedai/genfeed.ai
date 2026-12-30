import {
  extractMakerFromKey,
  MODEL_BRANDS,
} from '@genfeedai/contracts/constants';
import type {
  McpCard,
  McpCardAccount,
  McpCardAction,
  McpCardFact,
  McpCardMetric,
  McpCardView,
} from '@mcp/shared/interfaces/mcp-app.interface';
import {
  autoModelText,
  productionVocabularyLines,
  structuredPromptSections,
} from '@mcp/shared/utils/tool-result-text.util';

const SEPARATORS_PATTERN = /[_-]/g;

/** Field readers and card shapes shared by every card view builder. */

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function text(row: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

export function safeCardUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

/** Credits and usage: two decimals at most, grouped by thousands. */
export function formatAmount(value: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(
    value,
  );
}

export function fact(label: string, value: unknown): McpCardFact[] {
  const shown =
    typeof value === 'number' && Number.isFinite(value)
      ? formatAmount(value)
      : typeof value === 'string'
        ? value.trim()
        : '';
  return shown ? [{ label, value: shown }] : [];
}

/**
 * The structured prompt the generation sent (SUBJECT, CAMERA, …), as labelled
 * sections for the card's prompt dialog. A failed job keeps them: they say
 * what was asked for.
 */
export function structuredPromptFacts(
  row: Record<string, unknown>,
): McpCardFact[] {
  return structuredPromptSections(
    record(row.generationHarness).structuredPrompt,
  ).map(({ label, value }) => ({
    label: `${label.charAt(0)}${label.slice(1).toLowerCase()}`,
    value,
  }));
}

const CARD_VOCABULARY_TERMS = 4;

/** What the prompt's production terms mean, so a card teaches them too. */
export function vocabularyFacts(receipt: unknown): McpCardFact[] {
  const lines = productionVocabularyLines(receipt).slice(
    0,
    CARD_VOCABULARY_TERMS,
  );
  return lines.length > 0
    ? [{ label: 'Production terms', value: lines.join('\n') }]
    : [];
}

export function autoModelFacts(receipt: unknown): McpCardFact[] {
  const value = autoModelText(receipt);
  return value ? [{ label: 'Why Auto chose this model', value }] : [];
}

export function words(value: string): string {
  const spaced = value.replace(SEPARATORS_PATTERN, ' ').toLowerCase();
  return `${spaced.charAt(0).toUpperCase()}${spaced.slice(1)}`;
}

/** The connected account the API attached to a row, or nothing when it did not. */
export function accountOf(
  row: Record<string, unknown>,
  platform: string,
): McpCardAccount | undefined {
  const value = record(row.account);
  const handle = text(value, 'handle');
  const name = text(value, 'name');
  const avatarUrl = safeCardUrl(text(value, 'avatarUrl'));
  if (!handle && !name && !avatarUrl) return undefined;
  return {
    platform,
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(handle ? { handle } : {}),
    ...(name ? { name } : {}),
  };
}

export function summaryCard(
  title: string,
  facts: McpCardFact[],
  extra: Partial<McpCard> = {},
): McpCard {
  return {
    date: '',
    description: '',
    id: '',
    kind: 'summary',
    platform: '',
    status: '',
    title,
    ...extra,
    facts,
  };
}

/** A view of one card, with no count beside its title. */
export function single(title: string, card: McpCard): McpCardView {
  return {
    cards: [card],
    isCountHidden: true,
    layout: 'cards',
    title,
    total: 1,
  };
}

export function list(value: unknown): string[] {
  return (Array.isArray(value) ? value : []).filter(
    (item): item is string => typeof item === 'string' && Boolean(item.trim()),
  );
}

/** A list of short strings as chips, e.g. model names or answered fields. */
export function chips(
  label: string,
  values: string[],
  limit = 12,
): McpCardFact[] {
  if (!values.length) return [];
  const shown = values.slice(0, limit);
  const more = values.length - shown.length;
  return [
    {
      items: [
        ...shown.map((value) => ({ label: value })),
        ...(more > 0 ? [{ label: `+${more} more` }] : []),
      ],
      label,
      value: values.join(', '),
    },
  ];
}

/** Models as chips that carry their maker's logo. */
export function modelFact(
  label: string,
  models: readonly { key: string; label: string }[],
): McpCardFact[] {
  if (!models.length) return [];
  return [
    {
      // The maker only: a model's own identifier never reaches a card's chips.
      items: models.map((model) => {
        const maker = extractMakerFromKey(model.key);
        return {
          label: model.label,
          ...(MODEL_BRANDS[maker] ? { maker } : {}),
        };
      }),
      label,
      value: models.map((model) => model.label).join(', '),
    },
  ];
}

/** A share of a whole as a figure with its bar. */
export function percentMetric(
  label: string,
  value: unknown,
  extra: Partial<McpCardMetric> = {},
): McpCardMetric[] {
  if (typeof value !== 'number' || !Number.isFinite(value)) return [];
  const progress = Math.round(value);
  return [{ label, progress, value: `${progress}%`, ...extra }];
}

/** A file size in the unit people read it in. */
export function size(bytes: unknown): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return '';
  }
  return bytes >= 1024 * 1024 * 1024
    ? `${formatAmount(bytes / (1024 * 1024 * 1024))} GB`
    : `${formatAmount(bytes / (1024 * 1024))} MB`;
}

export function metric(
  label: string,
  value: unknown,
  extra: Partial<McpCardMetric> = {},
): McpCardMetric[] {
  return typeof value === 'number' && Number.isFinite(value)
    ? [{ label, value: formatAmount(value), ...extra }]
    : [];
}

const CHANNEL_LABELS: Readonly<Record<string, string>> = {
  devto: 'Dev.to',
  discord: 'Discord',
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  pinterest: 'Pinterest',
  reddit: 'Reddit',
  telegram: 'Telegram',
  threads: 'Threads',
  tiktok: 'TikTok',
  twitch: 'Twitch',
  twitter: 'X',
  x: 'X',
  youtube: 'YouTube',
};

/** A channel's display name: the API's own label, else a known brand spelling. */
export function channelLabel(platform: string, label = ''): string {
  return (
    label ||
    CHANNEL_LABELS[platform.toLowerCase()] ||
    words(platform) ||
    'Channel'
  );
}

export function utcStamp(value: string): string {
  const time = Date.parse(value);
  return Number.isNaN(time)
    ? ''
    : `${new Date(time).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export function rows(value: unknown): Record<string, unknown>[] {
  return (Array.isArray(value) ? value : []).map(record);
}

/** The brand's logo URL, when the API signed one for this caller. */
export function brandLogoUrl(row: Record<string, unknown>): string | undefined {
  return safeCardUrl(text(record(row.logo), 'cdnUrl'));
}

/**
 * Signed logo URLs belong to the card, not to the model: they are long and
 * expire. The card view is built first, then the logos leave the data.
 */
export function withoutBrandLogos(data: Record<string, unknown>) {
  const strip = (value: unknown) => {
    const { logo: _logo, logoUrl: _logoUrl, ...rest } = record(value);
    return rest;
  };
  const stripOrganization = (value: unknown) => {
    const organization = strip(value);
    return Array.isArray(organization.brands)
      ? { ...organization, brands: organization.brands.map(strip) }
      : organization;
  };
  const { organizationLogoUrl: _organizationLogoUrl, ...profile } = record(
    data.profile,
  );
  const { logo: _scannedLogo, ...rest } = data;
  return {
    ...rest,
    ...(Array.isArray(data.brands) ? { brands: data.brands.map(strip) } : {}),
    ...(data.brand ? { brand: strip(data.brand) } : {}),
    ...(Array.isArray(data.organizations)
      ? { organizations: data.organizations.map(stripOrganization) }
      : {}),
    ...(Object.keys(profile).length
      ? {
          profile: {
            ...profile,
            ...(Array.isArray(profile.brands)
              ? { brands: profile.brands.map(strip) }
              : {}),
          },
        }
      : {}),
  };
}

/**
 * The approval card's buttons: Approve only when the server minted the card a
 * proof that the click is the person's (#9754), Decline when the card can
 * answer or the connection lists `resolve_approval`. Without either, approving
 * stays in the Genfeed review inbox behind the card's link.
 */
export function approvalButtons(
  approvalId: string,
  canApprove: boolean,
  canDecline: boolean,
  approveLabel = 'Approve',
  declineLabel = 'Decline',
): { actions?: McpCardAction[] } {
  if (!canApprove && !canDecline) return {};
  const button = (decision: 'approve' | 'decline', label: string) => ({
    approvalId,
    decision,
    kind: 'resolve_approval' as const,
    label,
  });
  return {
    actions: [
      ...(canApprove ? [button('approve', approveLabel)] : []),
      button('decline', declineLabel),
    ],
  };
}

/**
 * A scheduling review card's buttons (#13003): Approve & schedule when the
 * card can show every post and holds a proof, then Request changes and
 * Reject, which the proof lets the card answer either way.
 */
export function scheduleReviewButtons(
  approvalId: string,
  canApprove: boolean,
  postCount: number,
): { actions: McpCardAction[] } {
  const button = (
    decision: 'approve' | 'decline' | 'request_changes',
    label: string,
  ) => ({
    approvalId,
    decision,
    kind: 'resolve_approval' as const,
    label,
    postCount,
  });
  return {
    actions: [
      ...(canApprove
        ? [button('approve', scheduleApproveLabel(postCount))]
        : []),
      button('request_changes', 'Request changes'),
      button('decline', 'Reject'),
    ],
  };
}

/** The Approve label for the posts that stay in the batch. */
export function scheduleApproveLabel(postCount: number): string {
  return postCount > 1
    ? `Approve & schedule ${postCount}`
    : 'Approve & schedule';
}
