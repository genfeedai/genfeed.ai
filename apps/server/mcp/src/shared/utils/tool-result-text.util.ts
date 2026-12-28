import { createOrganizationPlansRoute } from '@genfeedai/contracts/constants';
import { findProductionVocabularyTerm } from '@genfeedai/contracts/constants/production-vocabulary.constant';
import {
  describeAutoModelChoice,
  readAutoModelChoice,
} from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { McpCardFact } from '@mcp/shared/interfaces/mcp-app.interface';

const CAMEL_CASE_BOUNDARY_PATTERN = /([a-z0-9])([A-Z])/g;
const SEPARATORS_PATTERN = /[_-]/g;
const ID_FIELD = /(?:^|[ _-])ids?$|^uuid$/i;
const PRIVATE_FIELD =
  /token$|secret|password|^authorization$|^authorizationCode$|credentials|^headers$|^uploadUrl$|cursor|^generationHarness$/i;
const LABELS: Readonly<Record<string, string>> = {
  actionDetails: 'Details',
  brandLabel: 'Brand',
  conversationType: 'Type',
  currentBalance: 'Credits available',
  daysStalled: 'Days waiting',
  isOnboardingCompleted: 'Account setup complete',
  participantHandle: 'Handle',
  requestedByLabel: 'Requested by',
  timeRange: 'Period',
  trendPercentage: 'Usage change (%)',
  unreadCount: 'Unread',
  usage7Days: 'Credits used in the last 7 days',
  usage30Days: 'Credits used in the last 30 days',
};

/** Whether a person may read a field: no identifier, credential or page cursor. */
export function isDisplayField(key: string): boolean {
  return (
    !ID_FIELD.test(key.replace(CAMEL_CASE_BOUNDARY_PATTERN, '$1_$2')) &&
    !PRIVATE_FIELD.test(key)
  );
}

export function readableLabel(key: string): string {
  const label =
    LABELS[key] ??
    key
      .replace(CAMEL_CASE_BOUNDARY_PATTERN, '$1 $2')
      .replace(SEPARATORS_PATTERN, ' ');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function scalar(value: unknown): string {
  if (value === null) return 'Unavailable';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number')
    return Number.isFinite(value)
      ? String(Number(value.toPrecision(15)))
      : 'Unavailable';
  return typeof value === 'string' ? value : '';
}

const HARNESS_SOURCES: Readonly<Record<string, string>> = {
  brand: 'brand setting',
  default: 'default',
  organization: 'organization setting',
  request: 'this call',
};

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function joinPair(a: unknown, b: unknown): string | undefined {
  const parts = [text(a)?.trim(), text(b)?.trim()].filter(
    (part): part is string => Boolean(part),
  );
  return parts.length > 0 ? parts.join(', ') : undefined;
}

function joinList(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .map((entry) => text(entry)?.trim())
    .filter((entry): entry is string => Boolean(entry));
  return items.length > 0 ? items.join(', ') : undefined;
}

/**
 * The structured prompt a generation sent, as readable sections labelled
 * SUBJECT, CAMERA, … in display order. Empty when the receipt carries none.
 */
export function structuredPromptSections(raw: unknown): McpCardFact[] {
  if (!isRecord(raw)) return [];
  const assetType = text(raw.assetType);
  if (!assetType) return [];

  const blocks: McpCardFact[] = [];
  const push = (label: string, value: string | undefined) => {
    if (value) blocks.push({ label, value });
  };

  if (assetType === 'image' || assetType === 'video') {
    push('INTENT', text(raw.intent)?.trim());
    push('SUBJECT', text(raw.subject)?.trim());
    push('ACTION', text(raw.action)?.trim());
    push('SCENE', text(raw.scene)?.trim());
    push('CAMERA', joinPair(raw.camera, raw.lens));
    if (assetType === 'video') {
      push('CAMERA MOVEMENT', text(raw.cameraMovement)?.trim());
      push('PACING', text(raw.pacing)?.trim());
    }
    push('LIGHTING', text(raw.lighting)?.trim());
    push('STYLE & MOOD', joinPair(raw.style, raw.mood));
    push('THEME', text(raw.theme)?.trim());
    if (assetType === 'image') {
      push('VISIBLE TEXT', text(raw.visibleText)?.trim());
    } else {
      push('AUDIO', joinList(raw.sounds));
      push('SPEECH', text(raw.speech)?.trim());
    }
    push('AVOID', joinList(raw.avoid));
  } else if (assetType === 'music') {
    push('INTENT', text(raw.intent)?.trim());
    push('GENRE', text(raw.genre)?.trim());
    push('MOOD', text(raw.mood)?.trim());
    push('TEMPO', text(raw.tempo)?.trim());
    push('INSTRUMENTS', joinList(raw.instruments));
    push('STRUCTURE', text(raw.structure)?.trim());
    push('VOCALS', text(raw.vocals)?.trim());
    push('AVOID', joinList(raw.avoid));
  } else if (assetType === 'voice') {
    push('INTENT', text(raw.intent)?.trim());
    push('MODE', raw.isVerbatim !== false ? 'Verbatim' : 'Enhanced');
    push('SCRIPT', text(raw.script));
    push('DELIVERY', text(raw.delivery)?.trim());
    push('PACING', text(raw.pacing)?.trim());
    push('EMPHASIS', joinList(raw.emphasis));
  }

  return blocks;
}

function formatStructuredPromptBlocks(raw: unknown): string | undefined {
  const blocks = structuredPromptSections(raw).map(
    ({ label, value }) => `${label}\n${value}`,
  );
  return blocks.length > 0 ? blocks.join('\n\n') : undefined;
}

/** The receipt's production terms, with the user's words and the meaning. */
export function productionVocabularyLines(receipt: unknown): string[] {
  const entries = isRecord(receipt) ? receipt.vocabulary : undefined;
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry) => {
    const term = isRecord(entry)
      ? findProductionVocabularyTerm(String(entry.termId))
      : undefined;
    if (!term) return [];
    const heard = text(entry.heard);
    return [`${heard ? `"${heard}" → ` : ''}${term.name}: ${term.definition}`];
  });
}

/** Why Auto picked the model; undefined when the model was named. */
export function autoModelText(receipt: unknown): string | undefined {
  const choice = readAutoModelChoice(
    isRecord(receipt) ? receipt.autoModel : undefined,
  );
  return choice ? describeAutoModelChoice(choice) : undefined;
}

/**
 * Announces what a generation actually sent to the provider, so clients that
 * show only text content still see it. Identifiers, Knowledge and learning
 * receipts stay in structuredContent.
 */
export function harnessReceiptText(payload: unknown): string | undefined {
  const receipt = isRecord(payload) ? payload.generationHarness : undefined;
  if (!isRecord(receipt)) return undefined;
  const sent = text(receipt.enhancedPrompt);
  if (!sent) return undefined;
  const isApplied = receipt.status === 'applied';
  const source = HARNESS_SOURCES[String(receipt.source)];
  const packs = (
    Array.isArray(receipt.appliedPacks) ? receipt.appliedPacks : []
  )
    .flatMap((pack) =>
      isRecord(pack) && text(pack.id)
        ? [`${pack.id}${text(pack.version) ? ` ${pack.version}` : ''}`]
        : [],
    )
    .join(', ');
  const original = text(receipt.originalPrompt);
  const structuredBlocks = formatStructuredPromptBlocks(
    receipt.structuredPrompt,
  );
  const vocabulary = productionVocabularyLines(receipt);
  const autoModel = autoModelText(receipt);
  return [
    `Prompt enhancement: ${isApplied ? 'applied' : 'skipped'}${source ? ` (${source})` : ''}`,
    ...(structuredBlocks ? ['Structured prompt:', structuredBlocks] : []),
    isApplied ? 'Prompt sent to the model:' : 'Prompt sent unchanged:',
    sent,
    ...(isApplied && original && original !== sent
      ? ['Your original prompt:', original]
      : []),
    ...(vocabulary.length > 0
      ? ['Production terms in the prompt:', ...vocabulary]
      : []),
    ...(autoModel ? [`Why Auto chose this model: ${autoModel}`] : []),
    ...(packs ? [`Applied packs: ${packs}`] : []),
  ].join('\n');
}

const BRAND_NAMES_SHOWN = 8;

/** Which brands the caller can use, or how to get one when there are none. */
function brandLines(
  profile: Record<string, unknown>,
  brandsUrl: string | undefined,
): string[] {
  if (typeof profile.brandCount !== 'number') return [];
  if (
    profile.brandCount === 0 &&
    typeof profile.brandAccessMessage === 'string'
  )
    return [`Brands: none available to you. ${profile.brandAccessMessage}`];
  if (profile.brandCount === 0)
    return [
      `Brands: none yet. Generation needs a brand: create one in Genfeed${
        brandsUrl ? ` (${brandsUrl})` : ''
      } or ask an organization admin.`,
    ];
  const names = (Array.isArray(profile.brands) ? profile.brands : [])
    .flatMap((brand) =>
      isRecord(brand) && typeof brand.name === 'string' && brand.name
        ? [brand.name]
        : [],
    )
    .slice(0, BRAND_NAMES_SHOWN);
  if (names.length === 0) return [`Brands: ${profile.brandCount}`];
  const remaining = profile.brandCount - names.length;
  return [
    `Brands (${profile.brandCount}): ${names.join(', ')}${
      remaining > 0 ? `, and ${remaining} more` : ''
    }`,
  ];
}

/** The organizations an all-organizations connection can act in; the default is marked. */
function organizationLines(value: unknown): string[] {
  const names = (Array.isArray(value) ? value : []).flatMap((organization) =>
    isRecord(organization) &&
    typeof organization.name === 'string' &&
    organization.name
      ? [
          organization.isDefault === true
            ? `${organization.name} (default)`
            : organization.name,
        ]
      : [],
  );
  if (names.length < 2) return [];
  return [
    `Organizations: ${names.join(', ')}. Name one in the "organization" argument of any tool to act in it.`,
  ];
}

function spendLines(value: unknown): string[] {
  const sources = (Array.isArray(value) ? value : []).flatMap((entry) =>
    isRecord(entry) && typeof entry.source === 'string' && entry.source
      ? [`- ${readableLabel(entry.source)}: ${scalar(entry.amount ?? null)}`]
      : [],
  );
  return sources.length > 0
    ? ['Credits used by source in the last 30 days:', ...sources]
    : [];
}

export function accountToolText(
  value: unknown,
  options: { brandsUrl?: string; appUrl?: string } = {},
): string {
  const data = isRecord(value) ? value : {};
  const profile = isRecord(data.profile) ? data.profile : undefined;
  const credits = isRecord(data.credits) ? data.credits : undefined;
  const usage = isRecord(data.usage) ? data.usage : undefined;
  const lines: string[] = [];
  if (profile) {
    lines.push('Connected to Genfeed.');
    if (
      typeof profile.organizationName === 'string' &&
      profile.organizationName
    )
      lines.push(`Organization: ${profile.organizationName}`);
    if (typeof profile.role === 'string')
      lines.push(`Role: ${readableLabel(profile.role)}`);
    if (typeof profile.brandName === 'string' && profile.brandName)
      lines.push(`Active brand: ${profile.brandName}`);
    lines.push(...brandLines(profile, options.brandsUrl));
    lines.push(...organizationLines(data.organizations));
    if (typeof profile.isOnboardingCompleted === 'boolean')
      lines.push(
        `Account setup: ${profile.isOnboardingCompleted ? 'Complete' : 'Incomplete'}`,
      );
    if (profile.needsFirstPayment === true) {
      const paymentLink =
        options.appUrl && typeof profile.organizationSlug === 'string'
          ? ` (${options.appUrl}${createOrganizationPlansRoute(profile.organizationSlug)})`
          : '';
      lines.push(
        `Pay $5 to start: it buys $10 of credits, and the first X, Instagram and LinkedIn posts are written with them${paymentLink}.`,
      );
    }
  }
  if (credits)
    lines.push(
      `Credits available: ${scalar(credits.balance ?? credits.currentBalance ?? null)}`,
    );
  if (usage) {
    const metrics = credits
      ? Object.fromEntries(
          Object.entries(usage).filter(([key]) => key !== 'currentBalance'),
        )
      : usage;
    lines.push(
      ...Object.entries(metrics).flatMap(([key, value]) => {
        const shown = isDisplayField(key) ? scalar(value) : '';
        return shown ? [`${readableLabel(key)}: ${shown}`] : [];
      }),
      ...spendLines(usage.breakdown),
    );
  }
  return lines.join('\n') || 'Account details are unavailable.';
}
