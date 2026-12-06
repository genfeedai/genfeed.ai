import chalk from 'chalk';
import { formatLabel } from '@/ui/theme';

/**
 * A card the agent returned, as a short readable block: title, status, the main
 * fields and the link. The card is the one the app and MCP show; this reads the
 * same fields, so a result reads the same in the terminal.
 */

const MAX_TEXT_LENGTH = 280;
const MAX_LIST_ITEMS = 5;

type CardRecord = Record<string, unknown>;

function isRecord(value: unknown): value is CardRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function readTexts(value: unknown): string[] {
  return Array.isArray(value) ? value.map(readText).filter((entry) => entry.length > 0) : [];
}

function clip(value: string): string {
  const flat = value.replace(/\s+/g, ' ');
  return flat.length > MAX_TEXT_LENGTH ? `${flat.slice(0, MAX_TEXT_LENGTH - 1)}…` : flat;
}

/** A link in the app: an absolute http(s) URL as given, an app path on the app origin. */
function resolveLink(href: string, appUrl: string): string | undefined {
  try {
    const url =
      href.startsWith('/') && !href.startsWith('//') ? new URL(href, appUrl) : new URL(href);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function listLine(label: string, values: string[]): string[] {
  if (values.length === 0) return [];
  const shown = values.slice(0, MAX_LIST_ITEMS).join(', ');
  const more = values.length > MAX_LIST_ITEMS ? ` (+${values.length - MAX_LIST_ITEMS} more)` : '';
  return [formatLabel(label, `${shown}${more}`)];
}

/** What the person needs to decide an approval: what will run and on what. */
function approvalLines(data: CardRecord): string[] {
  const items = Array.isArray(data.items) ? data.items.filter(isRecord) : [];
  return [
    ...(readText(data.summary) ? [formatLabel('Action', clip(readText(data.summary)))] : []),
    ...items
      .slice(0, MAX_LIST_ITEMS)
      .map((item) => formatLabel(readText(item.label) || 'Item', clip(readText(item.value)))),
    ...(readText(data.status) ? [formatLabel('Approval', readText(data.status))] : []),
    ...(readText(data.expiresAt) ? [formatLabel('Expires', readText(data.expiresAt))] : []),
  ];
}

function metricLines(metrics: unknown): string[] {
  const items =
    isRecord(metrics) && Array.isArray(metrics.items) ? metrics.items.filter(isRecord) : [];
  return items.flatMap((item) => {
    const label = readText(item.label);
    return label && typeof item.value === 'number'
      ? [formatLabel(label, `${item.value}${readText(item.suffix)}`)]
      : [];
  });
}

/** The lines under the title, by what the card carries. */
function fieldLines(card: CardRecord): string[] {
  const text = readText(card.textContent) || readTexts(card.tweets)[0] || '';
  return [
    ...(text ? [formatLabel('Text', clip(text))] : []),
    ...listLine('Images', readTexts(card.images)),
    ...listLine('Videos', readTexts(card.videos)),
    ...listLine('Audio', readTexts(card.audio)),
    ...listLine(
      'Channels',
      [...readTexts(card.platforms), readText(card.platform)].filter(Boolean)
    ),
    ...(readText(card.scheduledAt)
      ? [formatLabel('Scheduled for', readText(card.scheduledAt))]
      : []),
    ...metricLines(card.metrics),
    ...(Array.isArray(card.outcomeBullets)
      ? readTexts(card.outcomeBullets).map((line) => `  • ${line}`)
      : []),
    ...(isRecord(card.data) && card.type === 'mutation_approval_card'
      ? approvalLines(card.data)
      : []),
  ];
}

function cardLinks(card: CardRecord, appUrl: string): string[] {
  const ctas = [
    ...(Array.isArray(card.ctas) ? card.ctas : []),
    ...(isRecord(card.primaryCta) ? [card.primaryCta] : []),
  ].filter(isRecord);
  const links = ctas.flatMap((cta) => {
    const link = resolveLink(readText(cta.href), appUrl);
    return link ? [formatLabel(readText(cta.label) || 'Link', chalk.cyan(link))] : [];
  });
  const open = readText(card.openHref) || readText(card.studioUrl);
  const openLink = open ? resolveLink(open, appUrl) : undefined;
  return [
    ...links,
    ...(openLink && !links.some((line) => line.includes(openLink))
      ? [formatLabel('Open', chalk.cyan(openLink))]
      : []),
  ];
}

/** One card as lines of output. */
export function renderCardBlock(card: CardRecord, appUrl: string): string[] {
  const type = readText(card.type) || 'card';
  const title = readText(card.title) || type;
  const state = readText(card.projectState) || readText(card.status);
  const description = readText(card.description) || readText(card.summaryText);
  return [
    `  ${chalk.cyan(title)}${state ? chalk.dim(` [${state}]`) : ''} ${chalk.dim(`(${type})`)}`,
    ...(description ? [`  ${chalk.dim(clip(description))}`] : []),
    ...fieldLines(card),
    ...cardLinks(card, appUrl),
  ];
}
