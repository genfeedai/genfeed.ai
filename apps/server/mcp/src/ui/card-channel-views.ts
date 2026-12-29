import type {
  McpCard,
  McpCardFact,
  McpCardIssue,
  McpCardView,
} from '@mcp/shared/interfaces/mcp-app.interface';
import {
  accountOf,
  channelLabel,
  fact,
  record,
  rows,
  summaryCard,
  text,
  utcStamp,
  words,
} from '@mcp/ui/card-fields';

/** A readiness check as a status badge: tone from the result, wording its own. */
function checkFact(label: string, result: unknown): McpCardFact[] {
  const status = typeof result === 'string' ? result.toLowerCase() : '';
  if (!status) return [];
  if (status === 'pass') {
    return [{ label, status: 'completed', value: 'Passed' }];
  }
  if (status === 'warn') {
    return [{ label, status: 'needs_attention', value: 'Warning' }];
  }
  if (status === 'fail') {
    return [{ label, status: 'failed', value: 'Failed' }];
  }
  return [{ label, status: 'unknown', value: 'Unknown' }];
}

const READINESS_LABELS: Readonly<Record<string, string>> = {
  blocked: 'Blocked',
  degraded: 'Degraded',
  publish_capable: 'Ready',
  unknown: 'Unknown',
};

/** One connected channel: can it publish, and which checks hold it back. */
function readinessCard(row: Record<string, unknown>): McpCard {
  const diagnostics = rows(row.diagnostics);
  const lead =
    diagnostics.find((item) => text(item, 'severity') === 'error') ??
    diagnostics.find((item) => text(item, 'severity') === 'warning') ??
    diagnostics[0];
  const providerKey = text(row, 'providerKey');
  const checks = [
    ...checkFact('Access token', row.tokenFreshness),
    ...checkFact('Permissions', row.permissionScopeStatus),
    ...checkFact('Callback URL', row.callbackUrlStatus),
    ...checkFact('App review', row.appReviewStatus),
    ...checkFact('Quota', row.quotaStatus),
  ];
  // Passed checks fold into one line. A check that could not be verified is
  // not a failure: it joins one "Not verified" line instead of its own row.
  const failed = checks.filter(
    (check) => !['completed', 'unknown'].includes(check.status ?? ''),
  );
  const unverified = checks.filter((check) => check.status === 'unknown');
  return summaryCard(
    channelLabel(providerKey),
    [
      ...(row.canSchedule === false
        ? [{ label: 'Scheduling', status: 'blocked', value: 'Blocked' }]
        : []),
      ...failed,
      ...(failed.length === 0 && unverified.length === 0 && checks.length
        ? [
            {
              label: 'Checks',
              status: 'completed',
              value: `All ${checks.length} passed`,
            },
          ]
        : []),
      ...(unverified.length
        ? fact(
            'Not verified',
            unverified.map((check) => check.label).join(', '),
          )
        : []),
      ...fact('Last check', utcStamp(text(row, 'lastSuccessfulValidationAt'))),
    ],
    {
      account: accountOf(row, providerKey),
      description:
        text(row, 'requiredAction') ||
        (lead ? text(lead, 'correctiveAction', 'message') : ''),
      id: text(row, 'credentialId') || providerKey,
      platform: providerKey,
      status: text(row, 'state') || 'unknown',
    },
  );
}

/** `get_brand_publishing_readiness`: one card per connected channel. */
export function buildReadinessView(payload: unknown): McpCardView {
  const channels = rows(
    Array.isArray(payload) ? payload : record(payload).data,
  );
  return {
    cards: channels.slice(0, 24).map(readinessCard),
    layout: 'cards',
    title: 'Publishing readiness',
    total: channels.length,
  };
}

/** What one channel accepts: modes, caption length and media kinds. */
function capabilityCard(row: Record<string, unknown>): McpCard {
  const platform = text(row, 'platform');
  const modes = (Array.isArray(row.publishModes) ? row.publishModes : [])
    .filter((mode): mode is string => typeof mode === 'string')
    .map(words);
  const kinds = (
    Array.isArray(record(row.media).kinds)
      ? (record(row.media).kinds as unknown[])
      : []
  )
    .filter((kind): kind is string => typeof kind === 'string')
    .map(words);
  const caption = record(row.caption);
  const maxLength = caption.extendedMaxLength ?? caption.maxLength;
  return summaryCard(
    channelLabel(platform, text(row, 'label')),
    [
      ...fact('Publish modes', modes.join(', ')),
      ...fact(
        'Caption limit',
        typeof maxLength === 'number' ? `${maxLength} characters` : '',
      ),
      ...fact('Media', kinds.join(', ')),
    ],
    {
      description: text(row, 'description'),
      id: platform,
      platform,
      status: text(row, 'status'),
    },
  );
}

/** `check_channel` (capabilities): one channel, or every channel Genfeed supports. */
export function buildCapabilitiesView(payload: unknown): McpCardView {
  const channels = Array.isArray(payload)
    ? rows(payload)
    : text(record(payload), 'platform')
      ? [record(payload)]
      : [];
  return {
    cards: channels.slice(0, 24).map(capabilityCard),
    layout: 'cards',
    title: 'Channels',
    total: channels.length,
  };
}

/** `check_channel` (validate): can this post go to this channel, and if not why. */
export function buildValidationView(payload: unknown): McpCardView {
  const data = record(payload);
  const platform = text(data, 'platform');
  const errors = rows(data.errors);
  const warnings = rows(data.warnings);
  const state = text(data, 'validationState');
  const readinessState = text(record(data.readiness), 'state');
  const issues: McpCardIssue[] = [
    ...errors.map((item) => ({
      message: text(item, 'message'),
      severity: 'error' as const,
    })),
    ...warnings.map((item) => ({
      message: text(item, 'message'),
      severity: 'warning' as const,
    })),
  ];
  const card = summaryCard(
    `${channelLabel(platform, text(record(data.capability), 'label'))} check`,
    readinessState
      ? [
          {
            label: 'Publishing readiness',
            status: readinessState,
            value: READINESS_LABELS[readinessState] ?? words(readinessState),
          },
        ]
      : [],
    {
      account: accountOf(data, platform),
      description:
        issues.length || data.valid !== true
          ? ''
          : 'Ready to schedule on this channel.',
      id: platform,
      issues,
      platform,
      status: state === 'warning' ? 'needs_attention' : state,
    },
  );
  return {
    cards: [card],
    isCountHidden: true,
    layout: 'cards',
    title: 'Channel check',
    total: 1,
  };
}
