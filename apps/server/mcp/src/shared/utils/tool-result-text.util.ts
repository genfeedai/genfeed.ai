import { TIKTOK_INBOX_DELIVERY_LABEL } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { findProductionVocabularyTerm } from '@genfeedai/contracts/constants/production-vocabulary.constant';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { McpCardFact } from '@mcp/shared/interfaces/mcp-app.interface';

const TRAILING_HIGH_SURROGATE_PATTERN = /[\uD800-\uDBFF]$/u;
const OPEN_LINK_LINE_PATTERN = /^\s*(?:-\s+)*\[Open [^\]]+\]\(https?:\/\/.*\)$/;
const CAMEL_CASE_BOUNDARY_PATTERN = /([a-z0-9])([A-Z])/g;
const SEPARATORS_PATTERN = /[_-]/g;
const URL_SUFFIX_PATTERN = /url$/i;
const URL_LABEL_SUFFIX_PATTERN = / ?url$/i;
const STATUS_FIELD_PATTERN = /^(status|state|executionState|role)$/;
const LINE_STARTS_PATTERN = /^/gm;

const MAX_ITEMS = 5;
const MAX_DEPTH = 3;
const MAX_FIELDS = 10;
const MAX_STRING_CHARS = 240;
const MAX_TEXT_CHARS = 2400;
const MORE_DETAILS = '… More details are available in the structured result.';
const PRIORITY_FIELD =
  /^(status|state|executionState|message|error|reason|warnings?|diagnostics|correctiveAction|requiredAction|canSchedule|authorizationUrl|nextStepUrl|editorUrl|name|label|title)$/i;

function preview(value: string): string {
  return value.length <= MAX_STRING_CHARS
    ? value
    : `${value.slice(0, MAX_STRING_CHARS).replace(TRAILING_HIGH_SURROGATE_PATTERN, '')}… [full text in structured result]`;
}

/** Keep complete lines (especially signed links); never cut a URL in half. */
function boundedSummary(value: string): string {
  if (value.length <= MAX_TEXT_CHARS) return value;
  const lines: string[] = [];
  let length = MORE_DETAILS.length + 1;
  let omitted = false;
  for (const line of value.split('\n')) {
    // Action/resource links remain usable for clients that only show text.
    const isLink = OPEN_LINK_LINE_PATTERN.test(line);
    if (!isLink && length + line.length + 1 > MAX_TEXT_CHARS) {
      omitted = true;
      continue;
    }
    lines.push(line);
    if (!isLink) length += line.length + 1;
  }
  return (omitted ? [...lines, MORE_DETAILS] : lines).join('\n');
}
const ID_FIELD = /(?:^|[ _-])ids?$|^uuid$/i;
const PRIVATE_FIELD =
  /token$|secret|password|^authorization$|^authorizationCode$|credentials|^headers$|^uploadUrl$|cursor|^generationHarness$/i;
const LABELS: Readonly<Record<string, string>> = {
  currentBalance: 'Credits available',
  isOnboardingCompleted: 'Account setup complete',
  trendPercentage: 'Usage change (%)',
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
  return typeof value === 'string' ? preview(value) : '';
}

function fields(value: unknown, depth: number): string {
  if (depth > MAX_DEPTH && value !== null && typeof value === 'object')
    return 'Additional details are available in the structured result.';
  if (Array.isArray(value)) {
    if (!value.length) return 'None found.';
    if (depth >= MAX_DEPTH && value.some(isRecord))
      return `${value.length} items; details are available in the structured result.`;
    const rows = value
      .slice(0, MAX_ITEMS)
      .map((item) => fields(item, depth + 1))
      .filter(Boolean);
    const remaining = value.length - MAX_ITEMS;
    return (
      rows.map((row) => `- ${row.replaceAll('\n', '\n  ')}`).join('\n') +
      (remaining > 0 ? `\n… ${remaining} more in the structured result.` : '')
    );
  }
  if (!isRecord(value)) return scalar(value);
  // A TikTok Inbox receipt reads `published` but is not a live post.
  const isInboxDelivery = value.isInboxDelivery === true;
  const entries = Object.entries(value)
    .filter(([key, item]) => isDisplayField(key) && item !== undefined)
    .sort(
      ([left], [right]) =>
        Number(PRIORITY_FIELD.test(right)) - Number(PRIORITY_FIELD.test(left)),
    );
  const rendered = entries
    .slice(0, MAX_FIELDS)
    .flatMap(([key, item]) => {
      if (URL_SUFFIX_PATTERN.test(key) && typeof item === 'string') {
        try {
          const url = new URL(item);
          if (
            ['https:', 'http:'].includes(url.protocol) &&
            !url.username &&
            !url.password
          )
            return [
              `[Open ${
                readableLabel(key)
                  .replace(URL_LABEL_SUFFIX_PATTERN, '')
                  .toLowerCase() || 'link'
              }](${url.href.replaceAll('(', '%28').replaceAll(')', '%29')})`,
            ];
        } catch {
          /* Invalid links have no display action. */
        }
        return [];
      }
      const rendered = fields(item, depth + 1);
      if (!rendered) return [];
      const display =
        STATUS_FIELD_PATTERN.test(key) && typeof item === 'string'
          ? isInboxDelivery && key !== 'role'
            ? TIKTOK_INBOX_DELIVERY_LABEL
            : readableLabel(item.toLowerCase())
          : rendered;
      return [
        isRecord(item) || (Array.isArray(item) && item.length)
          ? `${readableLabel(key)}:\n${display.replaceAll(LINE_STARTS_PATTERN, '  ')}`
          : `${readableLabel(key)}: ${display}`,
      ];
    })
    .join('\n');
  return entries.length > MAX_FIELDS
    ? `${rendered}\n${MORE_DETAILS}`
    : rendered;
}

/** Display text is a summary. Identifiers and complete payloads stay in structuredContent. */
export function formatToolData(value: unknown): string {
  return boundedSummary(fields(value, 0)) || 'No additional details returned.';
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
    ...(packs ? [`Applied packs: ${packs}`] : []),
  ].join('\n');
}

export function dataToolResult(data: unknown, label?: string) {
  const body = [formatToolData(data), harnessReceiptText(data)]
    .filter(Boolean)
    .join('\n\n');
  return {
    content: [
      { type: 'text' as const, text: label ? `${label}\n\n${body}` : body },
    ],
    structuredContent: { data },
  };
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

export function accountToolText(
  value: unknown,
  options: { brandsUrl?: string; firstPaymentUrl?: string } = {},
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
    if (profile.needsFirstPayment === true)
      lines.push(
        `Pay $5 to start: it buys $10 of credits, and the first X, Instagram and LinkedIn posts are written with them${
          options.firstPaymentUrl ? ` (${options.firstPaymentUrl})` : ''
        }.`,
      );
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
    lines.push(formatToolData(metrics));
  }
  return lines.join('\n') || 'Account details are unavailable.';
}
