import { describeProviderDraft } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { stripHtmlToPlainText } from '@genfeedai/helpers/security/strip-html.helper';
import type {
  McpCard,
  McpCardFact,
  McpCardView,
  McpGenericCardOptions,
  McpGenericSection,
} from '@mcp/shared/interfaces/mcp-app.interface';
import {
  isDisplayField,
  readableLabel,
} from '@mcp/shared/utils/tool-result-text.util';
import {
  channelLabel,
  chips,
  formatAmount,
  record,
  rows,
  safeCardUrl,
  single,
  size,
  summaryCard,
  text,
  utcStamp,
  words,
} from '@mcp/ui/card-fields';

/**
 * The card of an operation that has no card of its own. A merged tool opens
 * its card for every operation, so each result needs something a person can
 * read: a title, a status and a few labelled values. Identifiers, codes and
 * settings stay in the structured data for the agent.
 */

const MAX_CARDS = 24;
const MAX_FACTS = 12;
const MAX_ROW_FACTS = 5;
const MAX_FACT_CHARS = 300;
const MAX_ROW_FACT_CHARS = 80;
const MAX_CHIP_CHARS = 60;
const MAX_EXCERPTS = 8;
const MAX_WHOLE_FACTS = 40;
const MAX_WHOLE_ROW_FACTS = 12;

const READ_VERB_PATTERN = /^(?:get|list|search)_/;
const TITLE_KEYS = [
  'title',
  'label',
  'name',
  'displayName',
  'subject',
  'topic',
  'headline',
  'actionTitle',
  'participantName',
];
/** What an entry is called when it has no name of its own. */
const NAMED_AFTER_KEYS = [
  'adName',
  'adSetName',
  'adsetName',
  'adGroupName',
  'campaignName',
  'senderName',
  'authorName',
];
const BODY_KEYS = [
  'description',
  'summary',
  'excerpt',
  'preview',
  'message',
  'text',
  'content',
  'body',
  'prompt',
  'request',
  'actionSummary',
  'latestMessageText',
];
const STATUS_KEYS = ['status', 'state', 'executionState', 'scanStatus'];
const DATE_KEYS = [
  'scheduledAt',
  'scheduledDate',
  'publishedAt',
  'sentAt',
  'createdAt',
  'updatedAt',
];
const LINK_KEYS = [
  'authorizationUrl',
  'nextStepUrl',
  'reviewUrl',
  'editorUrl',
  'projectUrl',
  'appUrl',
  'publishedUrl',
  'draftUrl',
  'permalink',
  'url',
];
/** The links whose name says what opens. */
const LINK_NAME_PATTERN = /^(authorization|review|editor|project|draft)Url$/;
const KIND_KEYS = ['kind', 'type', 'category', 'platform'];
const AUTHOR_KEYS = ['author', 'authorName', 'senderName', 'from', 'role'];

/** Fields that describe the page of a list, not what it lists. */
const PAGE_FIELD_PATTERN =
  /^(?:total\w*|count|page\w*|limit|offset|has\w+|is(?:Truncated|ScanLimited|Partial)|windowDays|days|from|to|message|query|next\w*|meta|pagination|success|ok)$/;
/** Settings and bookkeeping: true, but nothing a person acts on. */
const TECHNICAL_FIELD_PATTERN =
  /(?:key|slug|hash|path|version|digest|checksum|seed|schema|uri|etag|url)$|^(?:meta|metadata|config|raw|object|identifier|entityModel|eventStream|isDeleted|success|ok|nodes|edges|inputSchema|sourceLabel|executionPathUsed|inboundSequence|isInboxVisible)$/i;
const ID_VALUE_PATTERN =
  /^(?:[a-z-]+:)?(?:(?=[a-z]*\d)[a-z0-9]{20,}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;
/** A URL, an app path, or a `provider/model` key. */
const ADDRESS_VALUE_PATTERN =
  /^(?:[a-z][a-z0-9+.-]*:\/\/|\/)\S*$|^[a-z][\w.-]*\/[\w./:-]+$/i;
const SNAKE_CODE_PATTERN = /^[a-z0-9]+(?:_[a-z0-9]+)+$/i;
const KEBAB_CODE_PATTERN = /^[a-z]+(?:-[a-z]+)+$/;
const LEADING_AT_PATTERN = /^@/;
const HANDLE_FIELD_PATTERN = /handle$/i;
/** A period as the API takes it: `7d`. */
const DAY_RANGE_PATTERN = /^(\d+)d$/;
const NAME_FIELD_PATTERN = /(?:name|handle|profile)$/i;
/** An amount the service could not give, which is not the same as none. */
const AMOUNT_FIELD_PATTERN = /(?:credits|cost|price|balance)$/i;
const LOWERCASE_WORD_PATTERN = /^[a-z]+$/;
const DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const DATE_LABEL_SUFFIX_PATTERN = / at$/;
const FLAG_LABEL_PREFIX_PATTERN = /^(?:is|has|can|was) /i;
const BYTES_SUFFIX_PATTERN = /bytes$/i;
const SECONDS_SUFFIX_PATTERN = /seconds$/i;
const MILLISECONDS_SUFFIX_PATTERN = /(?:ms|milliseconds)$/i;
const UNIT_LABEL_SUFFIX_PATTERN = / (?:bytes|seconds|ms|milliseconds)$/i;
const PERCENT_SUFFIX_PATTERN = /(?:percent|percentage)$/i;
const JSON_TEXT_PATTERN = /^\s*[{[]/;
/** Markup a rich text editor writes; `<your-name>` in plain text is not. */
const HTML_TAG_PATTERN =
  /<\/?(?:a|article|b|blockquote|br|code|div|em|figure|h[1-6]|i|img|li|ol|p|pre|script|section|span|strong|style|table|td|th|tr|u|ul)(?:\s[^<>]*)?\/?>/i;
const LABEL_WORD_PATTERN =
  /\b(?:facebook|linkedin|pinterest|reddit|twitter|youtube|tiktok|instagram|ai|ctr|seo|url|3d|api|mcp)\b/gi;
const LABEL_WORDS: Readonly<Record<string, string>> = {
  '3d': '3D',
  ai: 'AI',
  api: 'API',
  ctr: 'CTR',
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  mcp: 'MCP',
  pinterest: 'Pinterest',
  reddit: 'Reddit',
  seo: 'SEO',
  tiktok: 'TikTok',
  twitter: 'X',
  url: 'URL',
  youtube: 'YouTube',
};

const PROPER_NAMES: ReadonlySet<string> = new Set(Object.values(LABEL_WORDS));
const LABEL_PART_PATTERN = /\S+/g;

function properNames(value: string): string {
  return value.replace(
    LABEL_WORD_PATTERN,
    (word) => LABEL_WORDS[word.toLowerCase()] ?? word,
  );
}

function labelOf(key: string): string {
  return properNames(words(readableLabel(key)));
}

/** A label inside a sentence or after its parent: lower case, except names. */
function innerLabel(label: string): string {
  return label.replace(LABEL_PART_PATTERN, (part) =>
    PROPER_NAMES.has(part) ? part : part.toLowerCase(),
  );
}

/** An operation as a heading: `get_stalled_items` → Stalled items. */
function operationTitle(name: string): string {
  return properNames(words(name.replace(READ_VERB_PATTERN, '')));
}

/** A JSON:API resource carries its fields in `attributes`. */
function flatRow(value: unknown): Record<string, unknown> {
  const { attributes, type, ...row } = record(value);
  return attributes === undefined
    ? { ...row, ...(type === undefined ? {} : { type }) }
    : { ...row, ...record(attributes) };
}

function isRecordValue(value: unknown): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isBlank(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    value === '' ||
    (Array.isArray(value) && !value.length) ||
    (isRecordValue(value) && !Object.keys(record(value)).length)
  );
}

function isJsonText(value: string): boolean {
  if (!JSON_TEXT_PATTERN.test(value)) return false;
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

/** Written text: markup removed, and nothing that is an id, a code or JSON. */
function prose(value: string): string {
  const plain = (
    HTML_TAG_PATTERN.test(value) ? stripHtmlToPlainText(value) : value
  ).trim();
  return ID_VALUE_PATTERN.test(plain) ||
    ADDRESS_VALUE_PATTERN.test(plain) ||
    isJsonText(plain)
    ? ''
    : plain;
}

/** A short value in words, or nothing when only the agent can use it. */
function shortText(value: string): string {
  const plain = prose(value);
  if (!plain || plain === 'unknown' || plain === 'none') return '';
  if (DATE_TIME_PATTERN.test(plain)) return utcStamp(plain);
  return SNAKE_CODE_PATTERN.test(plain) ||
    KEBAB_CODE_PATTERN.test(plain) ||
    LOWERCASE_WORD_PATTERN.test(plain)
    ? properNames(words(plain))
    : plain;
}

/** A value as written when it is a name or a slug the next call takes. */
function wholeValue(key: string, value: string): string {
  const plain = value.trim();
  return KEBAB_CODE_PATTERN.test(plain) ||
    (NAME_FIELD_PATTERN.test(key) && !plain.includes('://'))
    ? plain
    : shortText(value);
}

function clipped(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit).trimEnd()}…` : value;
}

function proseKey(
  row: Record<string, unknown>,
  keys: string[],
): string | undefined {
  return keys.find((key) => prose(text(row, key)));
}

function firstProse(row: Record<string, unknown>, keys: string[]): string {
  const key = proseKey(row, keys);
  return key ? prose(text(row, key)) : '';
}

/** Small rates keep their digits in text: 0.0123 is not 0.01. */
function exactAmount(value: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 }).format(
    value,
  );
}

function titleOf(row: Record<string, unknown>): string {
  return clipped(firstProse(row, TITLE_KEYS), 160);
}

function scalarFact(
  key: string,
  value: unknown,
  isWhole: boolean,
): McpCardFact[] {
  const label = labelOf(key);
  const amount = isWhole ? exactAmount : formatAmount;
  if (typeof value === 'boolean') {
    return [
      {
        label: words(label.replace(FLAG_LABEL_PREFIX_PATTERN, '')),
        value: value ? 'Yes' : 'No',
      },
    ];
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return [];
    const unitLabel = label.replace(UNIT_LABEL_SUFFIX_PATTERN, '');
    if (BYTES_SUFFIX_PATTERN.test(key)) {
      const shown = size(value);
      return shown ? [{ label: unitLabel, value: shown }] : [];
    }
    if (MILLISECONDS_SUFFIX_PATTERN.test(key)) {
      return [{ label: unitLabel, value: `${amount(value / 1000)}s` }];
    }
    if (SECONDS_SUFFIX_PATTERN.test(key)) {
      return [{ label: unitLabel, value: `${amount(value)}s` }];
    }
    return [
      {
        label,
        value: PERCENT_SUFFIX_PATTERN.test(key)
          ? `${amount(value)}%`
          : amount(value),
      },
    ];
  }
  if (typeof value !== 'string') return [];
  if (key === 'platform') return [{ label, value: channelLabel(value) }];
  const days = DAY_RANGE_PATTERN.exec(value)?.[1];
  if (days) {
    return [{ label, value: `Last ${days} ${days === '1' ? 'day' : 'days'}` }];
  }
  if (!isWhole && HANDLE_FIELD_PATTERN.test(key) && prose(value)) {
    return [
      { label, value: `@${value.trim().replace(LEADING_AT_PATTERN, '')}` },
    ];
  }
  const shown = isWhole ? wholeValue(key, value) : shortText(value);
  return shown
    ? [
        {
          label: DATE_TIME_PATTERN.test(value)
            ? label.replace(DATE_LABEL_SUFFIX_PATTERN, '')
            : label,
          value: isWhole ? shown : clipped(shown, MAX_FACT_CHARS),
        },
      ]
    : [];
}

/** A list as chips: its own words, or the names of the things it holds. */
function listFact(
  key: string,
  values: unknown[],
  isWhole = false,
): McpCardFact[] {
  const label = labelOf(key);
  const limit = isWhole ? Number.POSITIVE_INFINITY : MAX_CHIP_CHARS;
  if (values.some(isRecordValue)) {
    const names = values.map((value) => titleOf(flatRow(value)));
    if (isWhole && !names.every(Boolean)) {
      const entries = values
        .map((value) => {
          const row = flatRow(value);
          const kind = KIND_KEYS.find((item) => shortText(text(row, item)));
          const details = inlineFacts(row, new Set(kind ? [kind] : []));
          return [kind ? shortText(text(row, kind)) : '', details]
            .filter(Boolean)
            .join(': ');
        })
        .filter(Boolean);
      return entries.length ? [{ label, value: entries.join('; ') }] : [];
    }
    return names.every(Boolean)
      ? chips(label, [...new Set(names.map((name) => clipped(name, limit)))])
      : [
          {
            label,
            value: `${formatAmount(values.length)} ${values.length === 1 ? 'entry' : 'entries'}`,
          },
        ];
  }
  const shown = values
    .map((value) =>
      typeof value === 'string'
        ? isWhole
          ? wholeValue(key, value)
          : shortText(value)
        : typeof value === 'number' && Number.isFinite(value)
          ? formatAmount(value)
          : '',
    )
    .filter(Boolean);
  return chips(label, [
    ...new Set(shown.map((value) => clipped(value, limit))),
  ]);
}

/** The values of a nested entry on one line. */
function inlineFacts(
  row: Record<string, unknown>,
  used: ReadonlySet<string> = new Set(),
): string {
  return factsOf(row, used, { isRow: true, isWhole: true })
    .map(
      ({ items, label, value }) =>
        `${innerLabel(label)} ${value || (items ?? []).map((item) => item.label).join(', ')}`,
    )
    .join(', ');
}

/** A change a person approves: what it was, and what it becomes. */
function changeFact(
  key: string,
  change: Record<string, unknown>,
): McpCardFact[] {
  const [before, after] = [change.from, change.to].map((value) => {
    if (isBlank(value)) return 'empty';
    if (isRecordValue(value)) return inlineFacts(flatRow(value)) || 'not shown';
    const [fact] = Array.isArray(value)
      ? listFact(key, value, true)
      : scalarFact(key, value, true);
    const shown =
      fact?.value || (fact?.items ?? []).map(({ label }) => label).join(', ');
    return shown || (typeof value === 'string' ? value : 'not shown');
  });
  return [{ label: labelOf(key), value: `${before} → ${after}` }];
}

function isChange(value: Record<string, unknown>): boolean {
  const keys = Object.keys(value);
  return keys.length === 2 && 'from' in value && 'to' in value;
}

function isShown(key: string, value: unknown): boolean {
  return (
    isDisplayField(key) && !TECHNICAL_FIELD_PATTERN.test(key) && !isBlank(value)
  );
}

function factsOf(
  row: Record<string, unknown>,
  used: ReadonlySet<string>,
  { isRow, isWhole }: McpGenericCardOptions,
): McpCardFact[] {
  return Object.entries(row)
    .filter(
      ([key, value]) =>
        !used.has(key) &&
        (isShown(key, value) ||
          (isWhole &&
            value === null &&
            isDisplayField(key) &&
            AMOUNT_FIELD_PATTERN.test(key))),
    )
    .flatMap(([key, value]) => {
      if (value === null)
        return [{ label: labelOf(key), value: 'Unavailable' }];
      if (Array.isArray(value)) return listFact(key, value, isWhole);
      if (!isRecordValue(value)) return scalarFact(key, value, isWhole);
      const child = flatRow(value);
      if (isWhole) {
        if (isChange(child)) return changeFact(key, child);
        // A single result gives its nested lists a section each.
        const listed = new Set(
          isRow
            ? []
            : Object.keys(child).filter((item) => isRecordList(child[item])),
        );
        return factsOf(child, listed, { isRow, isWhole }).map((item) => ({
          ...item,
          label: `${labelOf(key)} ${innerLabel(item.label)}`,
        }));
      }
      const name = titleOf(child);
      if (name) return [{ label: labelOf(key), value: name }];
      if (isRow) return [];
      return Object.entries(child)
        .filter(([childKey, item]) => isShown(childKey, item))
        .flatMap(([childKey, item]) =>
          Array.isArray(item)
            ? listFact(childKey, item)
            : scalarFact(childKey, item, false),
        )
        .map((item) => ({
          ...item,
          label: `${labelOf(key)}: ${innerLabel(item.label)}`,
        }));
    });
}

function isRecordList(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.length > 0 && value.every(isRecordValue);
}

/** One entry per label: the card lists its facts by label. */
function uniqueFacts(facts: McpCardFact[], limit: number): McpCardFact[] {
  return [...new Map(facts.map((item) => [item.label, item])).values()].slice(
    0,
    limit,
  );
}

/** The messages or passages a result holds, one line each. */
function excerpts(
  row: Record<string, unknown>,
  isWhole: boolean,
): {
  key?: string;
  value: string;
} {
  for (const [key, value] of Object.entries(row)) {
    if (!Array.isArray(value) || !value.length || !isShown(key, value))
      continue;
    const lines = rows(value).map((item) => {
      const entry = flatRow(item);
      const body = titleOf(entry) ? '' : firstProse(entry, BODY_KEYS);
      const author = firstProse(entry, AUTHOR_KEYS);
      return body
        ? `- ${author ? `${shortText(author)}: ` : ''}${isWhole ? body : clipped(body, 200)}`
        : '';
    });
    if (!lines.every(Boolean)) continue;
    if (isWhole) return { key, value: lines.join('\n') };
    const more = lines.length - MAX_EXCERPTS;
    return {
      key,
      value: [
        ...lines.slice(0, MAX_EXCERPTS),
        ...(more > 0 ? [`+${more} more`] : []),
      ].join('\n'),
    };
  }
  return { value: '' };
}

function genericCard(
  value: unknown,
  fallbackTitle: string,
  options: McpGenericCardOptions,
): McpCard {
  const { isRow, isWhole } = options;
  const row = flatRow(value);
  const titleKeys = isWhole ? [...TITLE_KEYS, ...NAMED_AFTER_KEYS] : TITLE_KEYS;
  const named = isWhole ? firstProse(row, titleKeys) : titleOf(row);
  const kind = KIND_KEYS.find((key) => shortText(text(row, key)));
  const title =
    named || (isRow && kind ? shortText(text(row, kind)) : '') || fallbackTitle;
  const body = firstProse(row, BODY_KEYS);
  const passages =
    !body && isRow === isWhole ? excerpts(row, isWhole) : { value: '' };
  // A draft delivered to the provider is not live; say where it waits.
  const isProviderDraft = row.isProviderDraft === true;
  const status = isProviderDraft
    ? describeProviderDraft(text(row, 'platform'))
    : text(row, ...STATUS_KEYS);
  const linkKey = LINK_KEYS.find((key) => safeCardUrl(text(row, key)));
  const url = linkKey && safeCardUrl(text(row, linkKey));
  const linkName =
    isWhole && linkKey
      ? (LINK_NAME_PATTERN.exec(linkKey)?.[1]?.toLowerCase() ?? '')
      : '';
  const platform = text(row, 'platform');
  const used = new Set([
    ...(isWhole
      ? [
          proseKey(row, titleKeys),
          proseKey(row, BODY_KEYS),
          ...(isProviderDraft
            ? [...STATUS_KEYS, 'isProviderDraft']
            : [STATUS_KEYS.find((key) => text(row, key))]),
          DATE_KEYS.find((key) => text(row, key)),
        ].filter((key) => key !== undefined)
      : [...TITLE_KEYS, ...BODY_KEYS, ...STATUS_KEYS, ...DATE_KEYS]),
    ...(platform ? ['platform'] : []),
    ...(isRow && !named && kind ? [kind] : []),
    ...(passages.key ? [passages.key] : []),
    // The lists of a single result get a section each.
    ...(isWhole && !isRow
      ? Object.keys(row).filter((key) => isRecordList(row[key]))
      : []),
  ]);
  // A key is what the next call takes, and it is written for people to read.
  const key = isWhole && isRow ? text(row, 'key') : '';
  const facts = uniqueFacts(
    [
      ...(key && key !== title ? [{ label: 'Key', value: key }] : []),
      ...factsOf(row, used, options),
    ].filter(
      (item) => !isWhole || (item.value !== title && item.value !== body),
    ),
    isRow ? 50 : isWhole ? MAX_WHOLE_FACTS : MAX_FACTS,
  );
  const limit = isWhole ? undefined : isRow ? 600 : 4000;
  return summaryCard(
    title,
    // A list is for scanning: short values only, and no flag that is off.
    isRow
      ? facts
          .filter((item) => item.value !== 'No')
          .filter((item) => isWhole || item.value.length <= MAX_ROW_FACT_CHARS)
          .map((item) =>
            isWhole
              ? { ...item, value: clipped(item.value, MAX_FACT_CHARS) }
              : item,
          )
          .slice(0, isWhole ? MAX_WHOLE_ROW_FACTS : MAX_ROW_FACTS)
      : facts,
    {
      date: text(row, ...DATE_KEYS),
      description: (body === title ? '' : body || passages.value).slice(
        0,
        limit,
      ),
      id: text(row, 'id'),
      platform,
      status,
      ...(url ? { linkLabel: `Open ${linkName}`.trim(), url } : {}),
    },
  );
}

/** The list a payload holds when its other fields only describe the page. */
function collectionOf(payload: unknown): unknown[] | undefined {
  if (Array.isArray(payload)) return payload;
  const entries = Object.entries(record(payload)).filter(([key]) =>
    isDisplayField(key),
  );
  const lists = entries.filter(([, value]) => Array.isArray(value));
  const [found] = lists;
  if (lists.length !== 1 || !found) return undefined;
  const values = found[1] as unknown[];
  return values.every(isRecordValue) &&
    entries.every(
      ([key, value]) =>
        key === found[0] || value === null || PAGE_FIELD_PATTERN.test(key),
    )
    ? values
    : undefined;
}

/** The one thing a payload wraps (`{ issue: {…} }`), with its message. */
function unwrapped(payload: unknown): Record<string, unknown> {
  const data = flatRow(payload);
  const entries = Object.entries(data).filter(
    ([key, value]) => isDisplayField(key) && !isBlank(value),
  );
  const [found, ...others] = entries.filter(([, value]) =>
    isRecordValue(value),
  );
  if (
    !found ||
    others.length ||
    entries.some(([key]) => key !== found[0] && !PAGE_FIELD_PATTERN.test(key))
  ) {
    return data;
  }
  const message = text(data, 'message');
  return { ...(message ? { message } : {}), ...flatRow(found[1]) };
}

function totalOf(payload: unknown, shown: number): number {
  const data = record(payload);
  const total = Object.entries(data).find(
    ([key, value]) =>
      key.startsWith('total') &&
      typeof value === 'number' &&
      Number.isFinite(value),
  )?.[1];
  return typeof total === 'number' ? Math.max(total, shown) : shown;
}

/** A readable view of any result, named after the operation that returned it. */
export function buildGenericView(name: string, payload: unknown): McpCardView {
  const title = operationTitle(name);
  const collection = collectionOf(payload);
  if (collection) {
    const isList = collection.every(isRecordValue);
    if (isList) {
      return {
        cards: collection.slice(0, MAX_CARDS).map((value, index) => {
          const card = genericCard(value, title, {
            isRow: true,
            isWhole: false,
          });
          return { ...card, id: card.id || `${name}-${index}` };
        }),
        layout: 'cards',
        title,
        total: totalOf(payload, collection.length),
      };
    }
    return single(title, summaryCard(title, listFact(title, collection)));
  }
  const card =
    typeof payload === 'string'
      ? summaryCard(title, [], { description: prose(payload).slice(0, 4000) })
      : genericCard(unwrapped(payload), title, {
          isRow: false,
          isWhole: false,
        });
  const isEmpty =
    !card.description &&
    !card.status &&
    !card.facts?.length &&
    card.title === title;
  return single(title, {
    ...card,
    ...(isEmpty
      ? READ_VERB_PATTERN.test(name)
        ? { description: 'Nothing to show yet.' }
        : { status: 'completed' }
      : {}),
  });
}

function sectionsOf(
  row: Record<string, unknown>,
  prefix = '',
): McpGenericSection[] {
  return Object.entries(row)
    .filter(([key, value]) => isShown(key, value))
    .flatMap(([key, value]) => {
      const title = prefix
        ? `${prefix} ${innerLabel(labelOf(key))}`
        : labelOf(key);
      if (isRecordList(value)) {
        return [
          {
            cards: value.map((item, index) =>
              genericCard(item, `${title} ${index + 1}`, {
                isRow: true,
                isWhole: true,
              }),
            ),
            title,
          },
        ];
      }
      return isRecordValue(value) ? sectionsOf(flatRow(value), title) : [];
    });
}

/**
 * The same reading of a result with nothing cut short, for its text: every
 * entry of a list, or one card followed by a section per list it holds.
 */
export function buildWholeGenericView(
  name: string,
  payload: unknown,
): { card?: McpCard; sections: McpGenericSection[]; total?: number } {
  const title = operationTitle(name);
  const collection = collectionOf(payload);
  if (collection) {
    return {
      sections: [
        {
          cards: collection.map((value, index) =>
            isRecordValue(value)
              ? genericCard(value, `Entry ${index + 1}`, {
                  isRow: true,
                  isWhole: true,
                })
              : summaryCard(String(value), []),
          ),
          title,
        },
      ],
      total: totalOf(payload, collection.length),
    };
  }
  if (typeof payload === 'string') {
    return {
      card: summaryCard(title, [], { description: prose(payload) }),
      sections: [],
    };
  }
  const row = unwrapped(payload);
  return {
    card: genericCard(row, title, { isRow: false, isWhole: true }),
    sections: sectionsOf(row),
  };
}
