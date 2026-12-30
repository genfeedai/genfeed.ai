import { getToolByName } from '@genfeedai/actions';
import { stripHtmlToPlainText } from '@genfeedai/helpers/security/strip-html.helper';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type {
  McpCard,
  McpCardFact,
  McpCardView,
  McpGenericSection,
  McpToolTextContext,
} from '@mcp/shared/interfaces/mcp-app.interface';
import {
  harnessReceiptText,
  isDisplayField,
  readableLabel,
} from '@mcp/shared/utils/tool-result-text.util';
import { buildOwnCardView } from '@mcp/ui/card-data';
import {
  channelLabel,
  record,
  rows,
  safeCardUrl,
  text,
  utcStamp,
  words,
} from '@mcp/ui/card-fields';
import { buildWholeGenericView } from '@mcp/ui/card-generic-view';
import { storyboardLines } from '@mcp/ui/card-storyboard';

/**
 * The text of a result, for clients that show no card: what the card says,
 * with the requested content in full and a useful next step. Everything else
 * a tool needs stays in structuredContent.
 */

const MAX_LIST_CHARS = 16_000;
const MIN_ROW_DETAIL_CHARS = 300;
const MIN_REPEATED_CHARS = 20;
const STATUS_CODE_PATTERN = /^[A-Za-z]+(?:[_-][A-Za-z]+)*$/;
const TRAILING_HIGH_SURROGATE_PATTERN = /[\uD800-\uDBFF]$/u;
const TRAILING_ELLIPSIS_PATTERN = /…$/;
const SENTENCE_END_PATTERN = /[.!?:]$/;
const URL_KEY_PATTERN = /url$/i;
const URL_LABEL_SUFFIX_PATTERN = / ?url$/i;
/** Pictures and upload targets: nothing a person opens. */
const UNOPENED_URL_PATTERN = /^upload|thumbnail|avatar|logo|banner|icon/i;
/** Lengths the cards cut text at without an ellipsis. */
const CARD_TEXT_LIMITS = new Set([240, 600, 4000, 60_000]);

function indent(value: string): string {
  return value.replaceAll('\n', '\n  ');
}

function clip(value: string, limit: number): string {
  return value.length <= limit
    ? value
    : `${value.slice(0, limit).replace(TRAILING_HIGH_SURROGATE_PATTERN, '')}…`;
}

function statusText(status: string): string {
  return STATUS_CODE_PATTERN.test(status) ? words(status) : status;
}

function linkText(label: string, value: string | undefined): string {
  const url = value ? safeCardUrl(value) : undefined;
  return url
    ? `[${label}](${url.replaceAll('(', '%28').replaceAll(')', '%29')})`
    : '';
}

/** Every string a person may read in a payload, as the cards write it. */
function readableStrings(value: unknown, found = new Set<string>()) {
  if (typeof value === 'string') {
    found.add(value.trim());
    found.add(stripHtmlToPlainText(value).trim());
  } else if (Array.isArray(value)) {
    for (const item of value) readableStrings(item, found);
  } else if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (isDisplayField(key)) readableStrings(item, found);
    }
  }
  return found;
}

/** Gives back what a card cut off, when only one text can be the original. */
function restorer(data: unknown): (value: string) => string {
  let strings: string[] | undefined;
  return (value) => {
    const isCut =
      TRAILING_ELLIPSIS_PATTERN.test(value) ||
      CARD_TEXT_LIMITS.has(value.length);
    if (!isCut) return value;
    strings ??= [...readableStrings(data)];
    if (strings.includes(value)) return value;
    const start = value.replace(TRAILING_ELLIPSIS_PATTERN, '');
    const originals = strings.filter(
      (item) => item.length > start.length && item.startsWith(start),
    );
    return originals.length === 1 ? originals[0] : value;
  };
}

function factText(fact: McpCardFact): string {
  const value = fact.items?.length
    ? fact.items
        .map((item) => {
          const name =
            item.label ||
            item.account?.name ||
            item.account?.handle ||
            (item.platform ? channelLabel(item.platform) : '');
          return item.status ? `${name} (${statusText(item.status)})` : name;
        })
        .filter(Boolean)
        .join(', ')
    : fact.value;
  return value ? `${fact.label}: ${indent(value)}` : '';
}

function figures(card: McpCard): string[] {
  return [
    ...(card.metrics ?? []).map(
      ({ label, trend, value }) =>
        `${label}: ${value}${trend ? ` (${trend.direction === 'flat' ? '' : `${trend.direction} `}${trend.label})` : ''}`,
    ),
    ...(card.promptFacts ?? []).map(factText),
    ...(card.facts ?? []).map(factText),
  ].filter(Boolean);
}

/** A listed post, story or review item: who, what, its numbers and its link. */
function postLines(card: McpCard, restore: (value: string) => string) {
  return (card.posts ?? []).map((post, index, posts) => {
    const { account, group } = post;
    const head = [
      account?.name || account?.handle,
      account ? channelLabel(account.platform) : '',
      ...(post.details ?? []),
      post.date ? utcStamp(post.date) || post.date : '',
    ].filter(Boolean);
    const numbers = [
      post.multiple ? `${post.multiple.value} their usual views` : '',
      ...post.stats.map(({ label, value }) => `${value} ${label}`),
    ].filter(Boolean);
    return [
      ...(group && group !== posts[index - 1]?.group ? [`${group}:`] : []),
      `- ${indent(restore(post.text))}`,
      ...[
        head.join(' · '),
        numbers.join(' · '),
        linkText(account ? 'Open post' : 'Open', post.url),
      ]
        .filter(Boolean)
        .map((line) => `  ${line}`),
    ].join('\n');
  });
}

function accountText(card: McpCard): string {
  const { account } = card;
  if (!account) return '';
  return [account.name, account.handle].filter(Boolean).join(' ');
}

function issueLines(card: McpCard): string[] {
  return [
    ...(card.issues ?? []).map(
      ({ message, severity }) =>
        `${severity === 'error' ? 'Error' : 'Warning'}: ${message}`,
    ),
    ...(card.failureReason ? [`Failed: ${card.failureReason}`] : []),
  ];
}

function contentOf(card: McpCard): string {
  return [...new Set([card.description, card.body])]
    .filter((value): value is string => Boolean(value))
    .join('\n\n');
}

function dateText(card: McpCard): string {
  return card.date ? utcStamp(card.date) || card.date : '';
}

/** One result, on lines of its own. */
function cardLines(
  card: McpCard,
  heading: string,
  restore: (value: string) => string,
): string[] {
  const title = card.title === heading ? '' : card.title;
  const content = restore(contentOf(card));
  const account = accountText(card);
  const stage = card.stage ? statusText(card.stage) : '';
  return [
    title ?? '',
    content === title ? '' : content,
    card.status ? `Status: ${statusText(card.status)}` : '',
    card.progress === undefined ? '' : `Progress: ${card.progress}%`,
    stage ? `Stage: ${stage}` : '',
    ...(card.storyboard ? storyboardLines(card.storyboard) : []),
    ...postLines(card, restore),
    ...figures(card).map(restore),
    ...issueLines(card),
    account ? `Account: ${account}` : '',
    card.author?.name || card.author?.handle
      ? `By: ${card.author.name ?? card.author.handle}`
      : '',
    card.platform ? `Channel: ${channelLabel(card.platform)}` : '',
    dateText(card) ? `Date: ${dateText(card)}` : '',
    linkText(card.linkLabel ?? 'Open', card.url),
  ].filter(Boolean);
}

/** One entry of a list: a line to scan, then its content. */
function rowText(
  card: McpCard,
  detailLimit: number,
  restore: (value: string) => string,
): string {
  const content = restore(contentOf(card));
  const title = card.title ?? '';
  // A title cut from the content below it says nothing more.
  const isRepeated =
    Boolean(title) &&
    content.startsWith(title.replace(TRAILING_ELLIPSIS_PATTERN, ''));
  const head = [
    isRepeated && content.length <= detailLimit && !content.includes('\n')
      ? content
      : title,
    card.status ? statusText(card.status) : '',
    card.progress === undefined ? '' : `${card.progress}%`,
    card.platform && channelLabel(card.platform) !== title
      ? channelLabel(card.platform)
      : '',
    accountText(card),
    dateText(card),
    ...figures(card).map(restore),
  ]
    .filter(Boolean)
    .join(' · ');
  return [
    `- ${head}`,
    ...[
      content === head || head.startsWith(content)
        ? ''
        : clip(content, detailLimit),
      ...issueLines(card),
      linkText(card.linkLabel ?? 'Open', card.url),
    ]
      .filter(Boolean)
      .map((line) => `  ${indent(line)}`),
  ].join('\n');
}

/** A list within a budget: long entries shorten before any entry is left out. */
function listText(
  cards: readonly McpCard[],
  total: number,
  restore: (value: string) => string,
): string {
  if (!cards.length && !total) return 'None found.';
  const full = cards.map((card) =>
    rowText(card, Number.POSITIVE_INFINITY, restore),
  );
  const isOver =
    cards.length > 1 &&
    full.reduce((length, row) => length + row.length + 1, 0) > MAX_LIST_CHARS;
  const share = Math.max(
    MIN_ROW_DETAIL_CHARS,
    Math.floor((MAX_LIST_CHARS * 0.8) / Math.max(1, cards.length)),
  );
  const entries = isOver
    ? cards.map((card) => rowText(card, share, restore))
    : full;
  const shown: string[] = [];
  let length = 0;
  for (const entry of entries) {
    if (isOver && shown.length && length + entry.length > MAX_LIST_CHARS) break;
    shown.push(entry);
    length += entry.length + 1;
  }
  const remaining = Math.max(total, cards.length) - shown.length;
  return [
    ...shown,
    ...(remaining > 0
      ? [`${remaining} more not listed; narrow the request to see them.`]
      : []),
  ].join('\n');
}

function calendarText(view: McpCardView): string {
  const calendar = view.calendar;
  if (!calendar) return '';
  return [
    ...calendar.days.map(({ date, posts }) =>
      posts.length
        ? `${date}:\n${posts.map((post) => rowText(post, MIN_ROW_DETAIL_CHARS, (value) => value)).join('\n')}`
        : `${date}: nothing scheduled`,
    ),
    ...(calendar.draftsCount
      ? [`Drafts without a date: ${calendar.draftsCount}`]
      : []),
  ].join('\n');
}

function viewText(
  view: McpCardView,
  heading: string,
  restore: (value: string) => string,
): string {
  if (view.calendar) return calendarText(view);
  if (view.organizations) {
    const { activeId, choices } = view.organizations;
    return choices
      .map(({ id, label }) => `- ${label}${id === activeId ? ' (active)' : ''}`)
      .join('\n');
  }
  if (view.cards.length === 1 && (view.isCountHidden || view.total <= 1)) {
    return cardLines(view.cards[0], view.title || heading, restore).join('\n');
  }
  return listText(view.cards, view.total, restore);
}

/** Links of a result its card has no place for, such as an editor or a receipt. */
function otherLinks(data: unknown, shown: string): string[] {
  const links = Object.entries(record(data)).flatMap(([key, value]) => {
    if (
      !URL_KEY_PATTERN.test(key) ||
      UNOPENED_URL_PATTERN.test(key) ||
      !isDisplayField(key) ||
      typeof value !== 'string'
    )
      return [];
    const label =
      readableLabel(key).replace(URL_LABEL_SUFFIX_PATTERN, '').toLowerCase() ||
      'link';
    const link = linkText(`Open ${label}`, value);
    const target = link.slice(link.indexOf(']('));
    return link && !shown.includes(target) ? [{ link, target }] : [];
  });
  return links
    .filter(
      ({ target }, index) =>
        links.findIndex((item) => item.target === target) === index,
    )
    .map(({ link }) => link);
}

/** What a card leaves out but a reader of the text asked for. */
const EXTRA_TEXT: Readonly<
  Record<string, (data: Record<string, unknown>, payload: unknown) => string[]>
> = {
  get_brand_context: brandContextText,
  get_brand_publishing_readiness: (_data, payload) =>
    rows(Array.isArray(payload) ? payload : record(payload).data).flatMap(
      (row) => {
        const fixes = diagnosticLines(rows(row.diagnostics));
        return fixes.length
          ? [`To fix for ${channelLabel(text(row, 'providerKey'))}:`, ...fixes]
          : [];
      },
    ),
  get_generation_options: (data) => {
    const models = rows(data.models).flatMap((model) => {
      const key = text(model, 'key');
      const label = text(model, 'label');
      return key ? [label && label !== key ? `${label} (${key})` : key] : [];
    });
    return models.length ? [`Models: ${models.join(', ')}`] : [];
  },
  get_visual_code_catalog: (data) => {
    if (data.isAvailable !== true) {
      const isMisconfigured =
        text(data, 'unavailableReason') ===
        'visual_code_renderer_configuration_invalid';
      return [
        `Next: ${isMisconfigured ? '' : 'try again later, or '}ask for a generated image or video instead.`,
      ];
    }
    return [
      'Next: ask for a quote with the size, length and format you want. It shows the cost before anything renders.',
    ];
  },
  get_workflow: (data) => {
    const steps = rows(data.nodes)
      .map(
        (node) =>
          text(record(node.data), 'label') ||
          text(node, 'label') ||
          words(text(node, 'type')),
      )
      .filter(Boolean);
    return steps.length ? [`Steps: ${steps.join(', ')}`] : [];
  },
  request_media_upload: () => [
    'Next: send the file to the upload address this call returned, then complete the upload.',
  ],
  validate_scheduler_target: channelFixes,
};

function diagnosticLines(items: Record<string, unknown>[]): string[] {
  return items.flatMap((item) => {
    const line = [
      ...new Set([text(item, 'message'), text(item, 'correctiveAction')]),
    ]
      .filter(Boolean)
      .map((part) => (SENTENCE_END_PATTERN.test(part) ? part : `${part}.`))
      .join(' ');
    return line ? [`- ${line}`] : [];
  });
}

function channelFixes(data: Record<string, unknown>): string[] {
  const fixes = [
    ...rows(data.errors),
    ...rows(data.warnings),
    ...rows(record(data.readiness).diagnostics),
  ]
    .map((item) => text(item, 'correctiveAction'))
    .filter(Boolean);
  return [...new Set(fixes)].map((fix) => `To fix: ${fix}`);
}

/** The brand's own words: what the writing must follow, and what informs it. */
function brandContextText(data: Record<string, unknown>): string[] {
  const rules = record(data.writingRules);
  const content = Object.fromEntries(
    Object.entries(record(data.layers)).filter(([key]) => key !== 'identity'),
  );
  const sections = wholeText('brand_context_layers', {
    layers: content,
  });
  const memories = rows(data.memories)
    .map((memory) => text(memory, 'summary'))
    .filter(Boolean);
  return [
    ...(text(rules, 'text') ? [`Writing rules:\n${text(rules, 'text')}`] : []),
    text(rules, 'notice'),
    rules.status === 'unavailable'
      ? `Writing rules are unavailable. ${text(rules, 'message', 'reason')}`.trim()
      : '',
    text(data, 'writingRulesHint'),
    Object.keys(content).length ? sections : '',
    memories.length
      ? `Memories:\n${memories.map((memory) => `- ${indent(memory)}`).join('\n')}`
      : '',
  ].filter(Boolean);
}

/** A result with no card of its own, with every list it holds written out. */
function wholeText(name: string, data: unknown): string {
  const { card, sections, total } = buildWholeGenericView(name, data);
  const keep = (value: string) => value;
  const heading = card?.title ?? '';
  const isTitled =
    Boolean(card) && heading !== buildWholeGenericView(name, {}).card?.title;
  const lines = card ? cardLines(card, isTitled ? '' : heading, keep) : [];
  const lists = sections.map((section: McpGenericSection) => {
    const list = listText(
      section.cards,
      card ? section.cards.length : (total ?? section.cards.length),
      keep,
    );
    return card ? `${section.title}:\n${list}` : list;
  });
  return [lines.join('\n'), ...lists].filter(Boolean).join('\n\n');
}

/** Facts of the card the prompt receipt below it says again, in full. */
function withoutRepeats(view: McpCardView, receipt: string): McpCardView {
  const isRepeated = (value: string | undefined) =>
    value !== undefined &&
    value.length >= MIN_REPEATED_CHARS &&
    receipt.includes(value.replace(TRAILING_ELLIPSIS_PATTERN, ''));
  const labels = new Set(receipt.split('\n'));
  return {
    ...view,
    cards: view.cards.map((card) => ({
      ...card,
      description: isRepeated(card.description) ? '' : card.description,
      facts: card.facts?.filter(
        (fact) =>
          !isRepeated(fact.value) && !labels.has(fact.label.toUpperCase()),
      ),
      promptFacts: card.promptFacts?.filter(
        (fact) =>
          !isRepeated(fact.value) && !labels.has(fact.label.toUpperCase()),
      ),
    })),
  };
}

export function toolDataText(
  data: unknown,
  name = 'result',
  { actions, input }: McpToolTextContext = {},
): string {
  if (data === null || data === undefined)
    return 'No additional details returned.';
  const receipt = harnessReceiptText(data) ?? '';
  const own = buildOwnCardView(name, data, actions, input);
  // A card that found nothing to show does not mean the result is empty.
  const hasOwnText = Boolean(
    own && (own.cards.length || own.calendar || own.organizations),
  );
  const body =
    own && hasOwnText
      ? viewText(
          receipt ? withoutRepeats(own, receipt) : own,
          own.title ?? '',
          restorer(data),
        )
      : wholeText(name, data);
  // What was left out or changed; a card has no field for it.
  const notice = text(record(data), 'notice');
  const main = [
    body,
    notice && !body.includes(notice) ? notice : '',
    ...otherLinks(data, body),
  ]
    .filter(Boolean)
    .join('\n');
  return (
    [main, ...(EXTRA_TEXT[name]?.(record(data), data) ?? [])]
      .filter(Boolean)
      .join('\n') || 'No additional details returned.'
  );
}

export function dataToolResult(
  data: unknown,
  { name, ...context }: McpToolTextContext & { name?: string } = {},
) {
  const heading = name ? getToolByName(name)?.title : undefined;
  return {
    content: [
      {
        text: [
          heading,
          toolDataText(data, name, context),
          harnessReceiptText(data),
        ]
          .filter(Boolean)
          .join('\n\n'),
        type: 'text' as const,
      },
    ],
    structuredContent: { data },
  };
}
