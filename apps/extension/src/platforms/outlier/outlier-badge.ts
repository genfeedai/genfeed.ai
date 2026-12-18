import type { OutlierMultiple } from '@genfeedai/helpers';
import { formatOutlierMultiple } from '@genfeedai/helpers/formatting/format/format.helper';
import type { RawSourceCapture } from '~models/imported-source.model';
import { openPostShortcut } from '~platforms/post-shortcut';
import {
  describeSaveOutcome,
  saveCapturedSource,
} from '~platforms/source-capture-control';
import { showToast } from '~platforms/ui/toast';
import { createShadowHost, GENFEED_FONT_STACK } from '~platforms/ui/tokens';
import { GENFEED_HOST_ATTRIBUTE } from '~theme/content-theme';
import type { TileSource } from './tile-source';

const CARD_WIDTH_PX = 296;
const CARD_GAP_PX = 6;
const VIEWPORT_MARGIN_PX = 8;

const NEW_POST_HOURS = 48;

const TREND_ICON = `<svg stroke="currentColor" fill="none" stroke-width="2.4" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/></svg>`;

const TIER_COLORS = {
  below: ['#be123c', '#fff'],
  above: ['#047857', '#fff'],
  outlier: ['#fbbf24', '#1f1300'],
  breakout: ['#6d28d9', '#fff'],
} as const;

function applyTier(node: HTMLElement, tier: keyof typeof TIER_COLORS): void {
  node.dataset.tier = tier;
  const [background, foreground] = TIER_COLORS[tier];
  node.style.backgroundColor = background;
  node.style.color = foreground;
}

const BADGE_CSS = `
  :host { all: initial; display: inline-flex; font-family: ${GENFEED_FONT_STACK}; }
  .pill {
    box-sizing: border-box; display: inline-flex; align-items: center; gap: 4px;
    height: 22px; margin: 0; padding: 0 8px 0 6px; border-radius: 9999px;
    border: 0; background: rgba(15, 20, 25, 0.78); color: #fff;
    box-shadow: 0 1px 6px rgba(0, 0, 0, 0.35);
    font: 700 12px/1 ${GENFEED_FONT_STACK}; font-variant-numeric: tabular-nums;
    cursor: pointer; white-space: nowrap; transition: filter 0.15s;
  }
  .pill:hover { filter: brightness(1.12); }
  .pill[data-tier="below"] svg { transform: scaleY(-1); }
  .pill[data-tier] { box-shadow: 0 0 0 1px #ffffff50, 0 1px 5px #0007; }
  .pill:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .pill svg { display: block; width: 13px; height: 13px; flex: none; }
  .pill[data-state="new"], .pill[data-state="nodata"] { font-weight: 600; }
`;

const CARD_CSS = `
  :host { all: initial; position: fixed; z-index: 2147483647; font-family: ${GENFEED_FONT_STACK}; }
  .card {
    box-sizing: border-box; width: ${CARD_WIDTH_PX}px; padding: 14px 16px 16px;
    border-radius: 16px; border: 1px solid var(--border); background: var(--card);
    color: var(--text); box-shadow: var(--shadow); font-size: 14px; line-height: 20px;
  }
  .card { max-height: calc(100vh - 16px); overflow: auto; overflow-wrap: anywhere; }
  .actions { display: flex; gap: 8px; margin-top: 12px; }
  .actions button { flex: auto; padding: 8px; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; border: 1px solid var(--border); border-radius: 8px; background: var(--card); color: var(--text); }
  .actions button:hover { background: var(--hover); }
  .actions button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .actions button:disabled { opacity: .65; cursor: default; }
  .head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
  .big { font-size: 30px; line-height: 34px; font-weight: 800; font-variant-numeric: tabular-nums; }
  .tier { padding: 2px 8px; border-radius: 9999px; border: 1px solid var(--border); background: var(--hover); font-size: 12px; font-weight: 700; }
  .sub { margin: 2px 0 12px; color: var(--muted); font-size: 13px; }
  .scale { position: relative; height: 8px; border-radius: 9999px; background: var(--border); }
  .dot { position: absolute; top: 50%; width: 16px; height: 16px; margin: -8px 0 0 -8px; box-sizing: border-box; border-radius: 50%; border: 3px solid var(--text); background: var(--card); }
  .ticks { position: relative; height: 16px; margin-top: 6px; color: var(--muted); font-size: 11px; font-weight: 600; }
  .ticks span { position: absolute; transform: translateX(-50%); }
  .ticks span:first-child { transform: none; }
  .ticks span:last-child { transform: translateX(-100%); }
  .rows { display: grid; grid-template-columns: 1fr auto; gap: 4px 12px; margin: 10px 0 0; padding: 10px 0 0; border-top: 1px solid var(--border); }
  .rows dt { color: var(--muted); }
  .rows dd { margin: 0; font-weight: 700; text-align: right; font-variant-numeric: tabular-nums; }
  .note { margin: 10px 0 0; color: var(--muted); font-size: 12px; line-height: 16px; }
`;

type OutlierBadgeScore = OutlierMultiple & {
  /** The creator's typical post this was scored against. */
  baseline: { medianViews: number; sampleSize: number } | null;
};

export interface OutlierBadgeInput extends TileSource {
  authorHandle?: string;
  platform?: 'twitter' | 'youtube' | 'instagram' | 'tiktok';
  /** What the page says about the age, such as "3d ago"; null when the page shows none. */
  ageText: string | null;
  creator: string;
  /** What the score is calculated from, said in the card, such as "Calculated by Genfeed from the numbers on this page.". */
  note: string;
  /** The kind of post, as a reader says it: "video" or "reel". */
  noun: string;
  metric?: 'views' | 'likes';
  score: OutlierBadgeScore;
  views: number;
}

const TIER_LABEL = {
  above: 'Above typical',
  below: 'Below typical',
  breakout: 'Breakout',
  outlier: 'Outlier',
} as const;

/** Views the way YouTube writes them: 420K, 1.2M. */
function formatViews(views: number): string {
  if (views >= 1_000_000) {
    return `${Number((views / 1_000_000).toFixed(1))}M`;
  }
  return views >= 1000 ? `${Math.round(views / 1000)}K` : String(views);
}

function pillText({ ratio, state }: OutlierMultiple): string {
  if (state === 'new') {
    return 'New';
  }
  return state === 'nodata' ? '—' : formatOutlierMultiple(ratio);
}

function pillLabel(score: OutlierMultiple, noun: string): string {
  if (score.state === 'new') {
    return 'Genfeed outlier score: too new to score';
  }
  if (score.state === 'nodata') {
    return 'Genfeed outlier score: not enough posts to score';
  }
  return `Genfeed outlier score: ${formatOutlierMultiple(score.ratio)} the typical ${noun} of this creator`;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function scaleNode(ratio: number, tier: keyof typeof TIER_COLORS): HTMLElement {
  const wrap = element('div');
  const scale = element('div', 'scale');
  scale.setAttribute('role', 'img');
  scale.setAttribute(
    'aria-label',
    `${formatOutlierMultiple(ratio)} on a scale from 1x to 10x and up`,
  );
  const dot = element('div', 'dot');
  dot.style.backgroundColor = TIER_COLORS[tier][0];
  dot.style.left = `${Math.min(1, Math.max(0, Math.log10(Math.max(ratio, 1)))) * 100}%`;
  scale.append(dot);
  const ticks = element('div', 'ticks');
  ticks.setAttribute('aria-hidden', 'true');
  for (const [text, left] of [
    ['1x', '0'],
    ['3x', '47.7%'],
    ['10x+', '100%'],
  ]) {
    const tick = element('span', undefined, text);
    tick.style.left = left;
    ticks.append(tick);
  }
  wrap.append(scale, ticks);
  return wrap;
}

function rows(entries: [string, string][]): HTMLElement {
  const list = element('dl', 'rows');
  for (const [term, detail] of entries) {
    list.append(
      element('dt', undefined, term),
      element('dd', undefined, detail),
    );
  }
  return list;
}

function cardActions(input: OutlierBadgeInput, url: string): HTMLElement {
  const {
    authorHandle,
    creator,
    externalIdentity,
    noun,
    platform,
    thumbnailUrl,
  } = input;
  const title = input.title || `${creator} ${noun}`;
  const actions = element('div', 'actions');
  const save = element('button', undefined, 'Save as source');
  save.type = 'button';
  save.addEventListener('click', async () => {
    if (save.disabled) return;
    save.disabled = true;
    save.textContent = 'Saving…';
    const raw: RawSourceCapture = {
      author: creator,
      authorHandle,
      canonicalUrl: url,
      externalIdentity,
      host:
        platform === 'twitter'
          ? 'x'
          : platform === 'youtube'
            ? 'youtube'
            : 'social',
      isSelection: false,
      media:
        platform === 'twitter'
          ? []
          : [{ kind: 'video', origin: 'player', url }],
      scope: 'page',
      text: input.title || '',
      title: platform === 'twitter' ? title.slice(0, 120) : title,
      typeHints: platform === 'twitter' ? [] : ['video'],
      url,
    };
    if (thumbnailUrl)
      raw.media.push({
        kind: 'image',
        origin: 'meta',
        label: 'Preview image',
        url: thumbnailUrl,
      });
    const response = await saveCapturedSource(raw).catch(() => undefined);
    const outcome = describeSaveOutcome(response);
    save.disabled = !outcome.isError;
    save.textContent = outcome.isError
      ? 'Save as source'
      : response?.data?.deduplicated
        ? 'Already saved'
        : 'Saved for later';
    showToast(outcome.message, outcome.isError);
  });
  const remix = element('button', undefined, 'Remix');
  remix.type = 'button';
  remix.addEventListener('click', () => {
    closeOutlierCard();
    void openPostShortcut('SHORTCUT_REMIX', {
      author: creator,
      content: title,
      platform,
      url,
    });
  });
  actions.append(save, remix);
  return actions;
}

/** The card behind a badge: the multiple, where it sits on 1x to 10x+, and what it was scored against. */
export function buildOutlierCard(input: OutlierBadgeInput): HTMLElement {
  const {
    ageText,
    creator,
    note,
    noun,
    score,
    views,
    metric = 'views',
  } = input;
  const card = element('div', 'card');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Outlier score');
  const head = element('div', 'head');
  const big = element('span', 'big', pillText(score));
  head.append(big);
  const sub = element('p', 'sub');
  if (score.state === 'ready' && score.ratio !== null && score.tier) {
    const tier = element('span', 'tier', TIER_LABEL[score.tier]);
    applyTier(tier, score.tier);
    head.append(tier);
    sub.textContent =
      score.ratio >= 1
        ? `${formatOutlierMultiple(score.ratio)} the typical ${noun} of ${creator}`
        : `Below the typical ${noun} of ${creator}`;
    card.append(head, sub, scaleNode(score.ratio, score.tier));
    if (score.baseline) {
      card.append(
        rows([
          [`This ${noun}`, `${formatViews(views)} ${metric}`],
          [
            `Typical ${noun}`,
            `${formatViews(score.baseline.medianViews)} ${metric}`,
          ],
          ['Baseline', `median of ${score.baseline.sampleSize}`],
          ...(ageText ? [['Posted', ageText] as [string, string]] : []),
        ]),
      );
    }
  } else if (score.state === 'new') {
    sub.textContent = `Genfeed scores a ${noun} once it is ${NEW_POST_HOURS} hours old, so early ${metric} are not compared with ${noun}s that have finished growing.`;
    card.append(head, sub);
  } else {
    sub.textContent = `Not enough ${noun}s to score. Genfeed needs at least 5 ${noun}s of ${creator} older than ${NEW_POST_HOURS} hours.`;
    card.append(head, sub);
  }
  card.append(element('p', 'note', note));
  if (input.url) card.append(cardActions(input, input.url));
  return card;
}

let openCard: HTMLElement | null = null;
let stopListening: (() => void) | null = null;

export function closeOutlierCard(): void {
  openCard?.remove();
  openCard = null;
  stopListening?.();
  stopListening = null;
}

function showCard(input: OutlierBadgeInput, anchor: DOMRect): void {
  closeOutlierCard();
  const { host, root } = createShadowHost({ css: CARD_CSS });
  root.append(buildOutlierCard(input));
  const left = Math.min(
    Math.max(VIEWPORT_MARGIN_PX, anchor.left),
    window.innerWidth - CARD_WIDTH_PX - VIEWPORT_MARGIN_PX,
  );
  const below = anchor.bottom + CARD_GAP_PX;
  document.body.append(host);
  const height = host.getBoundingClientRect().height;
  const top =
    below + height > window.innerHeight - VIEWPORT_MARGIN_PX
      ? Math.max(VIEWPORT_MARGIN_PX, anchor.top - CARD_GAP_PX - height)
      : below;
  host.style.left = `${left}px`;
  host.style.top = `${top}px`;
  openCard = host;
  root.querySelector('button')?.focus({ preventScroll: true });
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      closeOutlierCard();
    }
  };
  const onPointer = (event: Event): void => {
    if (!event.composedPath().includes(host)) {
      closeOutlierCard();
    }
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('pointerdown', onPointer, true);
  window.addEventListener('scroll', closeOutlierCard, {
    once: true,
    passive: true,
  });
  stopListening = () => {
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('pointerdown', onPointer, true);
    window.removeEventListener('scroll', closeOutlierCard);
  };
}

/** A pill that opens its card; the host is positioned by the caller. */
export function createOutlierBadge(input: OutlierBadgeInput): HTMLDivElement {
  const { host, root } = createShadowHost({ css: BADGE_CSS });
  const pill = element('button', 'pill');
  pill.type = 'button';
  pill.dataset.state = input.score.state;
  if (input.score.tier) {
    applyTier(pill, input.score.tier);
  }
  const suffix =
    input.metric === 'likes' && input.score.state === 'ready' ? ' likes' : '';
  pill.setAttribute(
    'aria-label',
    pillLabel(input.score, input.noun) + (suffix ? ' by likes' : ''),
  );
  if (input.score.state === 'ready') {
    const icon = element('span');
    icon.style.display = 'inline-flex';
    icon.innerHTML = TREND_ICON;
    pill.append(icon);
  }
  pill.append(element('span', undefined, pillText(input.score) + suffix));
  pill.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    showCard(input, pill.getBoundingClientRect());
  });
  root.append(pill);
  return host;
}

/** Whether a page mutation only added or removed Genfeed's own nodes, so a scan would find nothing new. */
export function isOwnMutation(mutation: MutationRecord): boolean {
  const nodes = [...mutation.addedNodes, ...mutation.removedNodes];
  return (
    nodes.length > 0 &&
    nodes.every(
      (node) =>
        node instanceof Element && node.hasAttribute(GENFEED_HOST_ATTRIBUTE),
    )
  );
}
