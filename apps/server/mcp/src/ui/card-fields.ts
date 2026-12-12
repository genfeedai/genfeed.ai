import type {
  McpCard,
  McpCardAccount,
  McpCardAction,
  McpCardFact,
  McpCardMetric,
} from '@mcp/shared/interfaces/mcp-app.interface';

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

/**
 * Signed logo URLs belong to the card, not to the model: they are long and
 * expire. The card view is built first, then the logos leave the data.
 */
export function withoutBrandLogos(data: Record<string, unknown>) {
  const strip = (value: unknown) => {
    const { logo: _logo, ...rest } = record(value);
    return rest;
  };
  const { organizationLogoUrl: _organizationLogoUrl, ...profile } = record(
    data.profile,
  );
  return {
    ...data,
    ...(Array.isArray(data.brands) ? { brands: data.brands.map(strip) } : {}),
    ...(data.brand ? { brand: strip(data.brand) } : {}),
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
      button('decline', 'Decline'),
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
