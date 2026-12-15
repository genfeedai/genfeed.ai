import { stripHtmlToPlainText } from '@genfeedai/helpers/security/strip-html.helper';
import type {
  McpCard,
  McpCardFact,
  McpCardView,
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

const READ_VERB_PATTERN = /^(?:get|list|search)_/;
const TITLE_KEYS = [
  'title',
  'label',
  'name',
  'displayName',
  'subject',
  'topic',
  'headline',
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
  'reviewUrl',
  'editorUrl',
  'projectUrl',
  'appUrl',
  'publishedUrl',
  'permalink',
  'url',
];
const KIND_KEYS = ['kind', 'type', 'category', 'platform'];
const AUTHOR_KEYS = ['author', 'authorName', 'senderName', 'from', 'role'];

/** Fields that describe the page of a list, not what it lists. */
const PAGE_FIELD_PATTERN =
  /^(?:total\w*|count|page\w*|limit|offset|has\w+|is(?:Truncated|ScanLimited|Partial)|windowDays|days|from|to|message|query|next\w*|meta|pagination|success|ok)$/;
/** Settings and bookkeeping: true, but nothing a person acts on. */
const TECHNICAL_FIELD_PATTERN =
  /(?:key|slug|hash|path|version|digest|checksum|seed|schema|uri|etag|url)$|^(?:meta|metadata|config|raw|object|identifier|entityModel|eventStream|isDeleted|success|ok|nodes|edges|inputSchema)$/i;
const ID_VALUE_PATTERN =
  /^(?:[a-z-]+:)?(?:(?=[a-z]*\d)[a-z0-9]{20,}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;
/** A URL, an app path, or a `provider/model` key. */
const ADDRESS_VALUE_PATTERN =
  /^(?:[a-z][a-z0-9+.-]*:\/\/|\/)\S*$|^[a-z][\w.-]*\/[\w./:-]+$/i;
const SNAKE_CODE_PATTERN = /^[a-z0-9]+(?:_[a-z0-9]+)+$/i;
const KEBAB_CODE_PATTERN = /^[a-z]+(?:-[a-z]+)+$/;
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
const HTML_TAG_PATTERN = /<\/?[a-z][^>]*>/i;
const LABEL_WORD_PATTERN =
  /\b(?:linkedin|youtube|tiktok|instagram|ai|seo|url|3d|api)\b/gi;
const LABEL_WORDS: Readonly<Record<string, string>> = {
  '3d': '3D',
  ai: 'AI',
  api: 'API',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  seo: 'SEO',
  tiktok: 'TikTok',
  url: 'URL',
  youtube: 'YouTube',
};

function properNames(value: string): string {
  return value.replace(
    LABEL_WORD_PATTERN,
    (word) => LABEL_WORDS[word.toLowerCase()] ?? word,
  );
}

function labelOf(key: string): string {
  return properNames(words(readableLabel(key)));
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

/** Written text: markup removed, and nothing that is an id, a code or JSON. */
function prose(value: string): string {
  const plain = (
    HTML_TAG_PATTERN.test(value) ? stripHtmlToPlainText(value) : value
  ).trim();
  return ID_VALUE_PATTERN.test(plain) ||
    ADDRESS_VALUE_PATTERN.test(plain) ||
    JSON_TEXT_PATTERN.test(plain)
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

function clipped(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit).trimEnd()}…` : value;
}

function firstProse(row: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = prose(text(row, key));
    if (value) return value;
  }
  return '';
}

function titleOf(row: Record<string, unknown>): string {
  return clipped(firstProse(row, TITLE_KEYS), 160);
}

function scalarFact(key: string, value: unknown): McpCardFact[] {
  const label = labelOf(key);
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
      return [{ label: unitLabel, value: `${formatAmount(value / 1000)}s` }];
    }
    if (SECONDS_SUFFIX_PATTERN.test(key)) {
      return [{ label: unitLabel, value: `${formatAmount(value)}s` }];
    }
    return [
      {
        label,
        value: PERCENT_SUFFIX_PATTERN.test(key)
          ? `${formatAmount(value)}%`
          : formatAmount(value),
      },
    ];
  }
  if (typeof value !== 'string') return [];
  if (key === 'platform') return [{ label, value: channelLabel(value) }];
  const shown = shortText(value);
  return shown
    ? [
        {
          label: DATE_TIME_PATTERN.test(value)
            ? label.replace(DATE_LABEL_SUFFIX_PATTERN, '')
            : label,
          value: clipped(shown, MAX_FACT_CHARS),
        },
      ]
    : [];
}

/** A list as chips: its own words, or the names of the things it holds. */
function listFact(key: string, values: unknown[]): McpCardFact[] {
  const label = labelOf(key);
  if (values.some(isRecordValue)) {
    const names = values.map((value) => titleOf(flatRow(value)));
    return names.every(Boolean)
      ? chips(label, [
          ...new Set(names.map((name) => clipped(name, MAX_CHIP_CHARS))),
        ])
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
        ? shortText(value)
        : typeof value === 'number' && Number.isFinite(value)
          ? formatAmount(value)
          : '',
    )
    .filter(Boolean);
  return chips(label, [
    ...new Set(shown.map((value) => clipped(value, MAX_CHIP_CHARS))),
  ]);
}

function isShown(key: string, value: unknown): boolean {
  return (
    isDisplayField(key) && !TECHNICAL_FIELD_PATTERN.test(key) && !isBlank(value)
  );
}

function factsOf(
  row: Record<string, unknown>,
  used: ReadonlySet<string>,
  isRow: boolean,
): McpCardFact[] {
  return Object.entries(row)
    .filter(([key, value]) => !used.has(key) && isShown(key, value))
    .flatMap(([key, value]) => {
      if (Array.isArray(value)) return listFact(key, value);
      if (!isRecordValue(value)) return scalarFact(key, value);
      const child = flatRow(value);
      const name = titleOf(child);
      if (name) return [{ label: labelOf(key), value: name }];
      if (isRow) return [];
      return Object.entries(child)
        .filter(([childKey, item]) => isShown(childKey, item))
        .flatMap(([childKey, item]) =>
          Array.isArray(item)
            ? listFact(childKey, item)
            : scalarFact(childKey, item),
        )
        .map((item) => ({
          ...item,
          label: `${labelOf(key)}: ${item.label.toLowerCase()}`,
        }));
    });
}

/** One entry per label: the card lists its facts by label. */
function uniqueFacts(facts: McpCardFact[], limit: number): McpCardFact[] {
  return [...new Map(facts.map((item) => [item.label, item])).values()].slice(
    0,
    limit,
  );
}

/** The messages or passages a result holds, one line each. */
function excerpts(row: Record<string, unknown>): {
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
        ? `- ${author ? `${shortText(author)}: ` : ''}${clipped(body, 200)}`
        : '';
    });
    if (!lines.every(Boolean)) continue;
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
  isRow: boolean,
): McpCard {
  const row = flatRow(value);
  const named = titleOf(row);
  const kind = KIND_KEYS.find((key) => shortText(text(row, key)));
  const title =
    named || (isRow && kind ? shortText(text(row, kind)) : '') || fallbackTitle;
  const body = firstProse(row, BODY_KEYS);
  const passages = !isRow && !body ? excerpts(row) : { value: '' };
  const status = text(row, ...STATUS_KEYS);
  const url = LINK_KEYS.map((key) => safeCardUrl(text(row, key))).find(Boolean);
  const platform = text(row, 'platform');
  const used = new Set([
    ...TITLE_KEYS,
    ...BODY_KEYS,
    ...STATUS_KEYS,
    ...DATE_KEYS,
    ...(platform ? ['platform'] : []),
    ...(isRow && !named && kind ? [kind] : []),
    ...(passages.key ? [passages.key] : []),
  ]);
  const facts = uniqueFacts(factsOf(row, used, isRow), isRow ? 50 : MAX_FACTS);
  return summaryCard(
    title,
    // A list is for scanning: short values only, and no flag that is off.
    isRow
      ? facts
          .filter(
            (item) =>
              item.value !== 'No' && item.value.length <= MAX_ROW_FACT_CHARS,
          )
          .slice(0, MAX_ROW_FACTS)
      : facts,
    {
      date: text(row, ...DATE_KEYS),
      description: (body === title ? '' : body || passages.value).slice(
        0,
        isRow ? 600 : 4000,
      ),
      id: text(row, 'id'),
      platform,
      status,
      ...(url ? { linkLabel: 'Open', url } : {}),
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
          const card = genericCard(value, title, true);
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
      : genericCard(unwrapped(payload), title, false);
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
