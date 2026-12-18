import { computeOutlierBaseline, getOutlierMultiple } from '@genfeedai/helpers';
import {
  extractXPublicationCandidate,
  extractXPublicationIdentity,
} from '../x-publication-dom';
import {
  closeOutlierCard,
  createOutlierBadge,
  isOwnMutation,
} from './outlier-badge';
import { isOutlierShown } from './outlier-settings';
import { watchOutlierSettings } from './outlier-settings-watch';
import { parseCompactViews } from './youtube-channel-scan';

const PROFILE = /^\/([a-z0-9_]{1,15})\/?$/i;
const RESERVED = new Set([
  'home',
  'explore',
  'notifications',
  'messages',
  'settings',
  'search',
  'i',
  'compose',
  'login',
  'jobs',
  'bookmarks',
  'communities',
  'premium',
  'lists',
]);
const HOST = /^(?:www\.|mobile\.)?(?:x|twitter)\.com$/i;
const VIEWS = /(?:^|\s)(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?[KMB]?)\s+views?\b/i;
const LIKES = /^(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?[KMB]?)\s+likes?\b/i;
const BADGE = 'data-genfeed-x-score';
const MAX_SAMPLES = 100;

export function profileHandle(path: string) {
  const name = PROFILE.exec(path)?.[1]?.toLowerCase();
  return name && !RESERVED.has(name) ? name : null;
}

interface Sample {
  id: string;
  metric: 'likes' | 'views';
  count: number;
  publishedAtMs: number;
}
function readPost(article: Element, handle: string) {
  if (
    article.closest('[data-testid="placementTracking"], [role="dialog"]') ||
    article.querySelector(
      '[data-testid="socialContext"], [data-testid="promotedIndicator"]',
    )
  )
    return null;
  const candidate = extractXPublicationCandidate(article);
  const identity = candidate ?? extractXPublicationIdentity(article);
  if (!identity || identity.authorHandle !== handle) return null;
  const group = [...article.querySelectorAll('[role="group"]')].find(
    (node) =>
      node.closest('article') === article &&
      !node.closest('[role="link"]') &&
      node.querySelector('[data-testid="like"],[data-testid="unlike"]'),
  );
  if (!group) return null;
  const analytics = group.querySelector(
    `a[href$="/status/${identity.externalId}/analytics"]`,
  );
  const label =
    VIEWS.exec(analytics?.getAttribute('aria-label') ?? '') ??
    VIEWS.exec(group.getAttribute('aria-label') ?? '');
  const views = parseCompactViews(label?.[1] ?? analytics?.textContent ?? '');
  const like = group.querySelector(
    '[data-testid="like"],[data-testid="unlike"]',
  );
  const count =
    views ??
    parseCompactViews(
      LIKES.exec(like?.getAttribute('aria-label') ?? '')?.[1] ??
        like?.textContent ??
        '',
    );
  if (count === null || !Number.isSafeInteger(count)) return null;
  const metric: Sample['metric'] = views === null ? 'likes' : 'views';
  return {
    group,
    title: candidate?.description,
    sample: {
      id: identity.externalId,
      count,
      metric,
      publishedAtMs: Date.parse(identity.publicationDate),
    },
  };
}

function postBaseline(samples: Sample[], handle: string, nowMs: number) {
  const scope = {
    accountId: handle,
    organizationId: 'extension',
    contentType: 'post',
    platform: 'twitter',
  };
  const result = computeOutlierBaseline({
    nowMs,
    scope,
    posts: samples.map((sample) => ({
      ...scope,
      id: sample.id,
      publishedAtMs: sample.publishedAtMs,
      views: sample.count,
      isDeleted: false,
      isPinned: false,
      isPromoted: false,
    })),
  });
  return result.median === null
    ? null
    : { medianViews: result.median, sampleSize: result.sampleSize };
}

const TWEET = 'article[data-testid="tweet"]';
function changesPost(
  record: MutationRecord,
  cache: WeakMap<Element, ReturnType<typeof readPost>>,
) {
  if (isOwnMutation(record)) return false;
  const target = record.target;
  const article = target instanceof Element && target.closest(TWEET);
  if (article && target instanceof Element) {
    if (target.closest('[contenteditable="true"], [data-testid="videoPlayer"]'))
      return false;
    if (
      record.type === 'attributes' &&
      !target.matches(
        'time, a, [role="group"], [data-testid="like"], [data-testid="unlike"]',
      )
    )
      return false;
    cache.delete(article);
    return true;
  }
  if (record.type !== 'childList') return false;
  let changed = false;
  for (const node of [...record.addedNodes, ...record.removedNodes]) {
    if (!(node instanceof Element)) continue;
    if (node.matches(TWEET)) {
      cache.delete(node);
      changed = true;
    } else if (node.childElementCount) {
      for (const row of node.querySelectorAll(TWEET)) {
        cache.delete(row);
        changed = true;
      }
    }
  }
  return changed;
}

// X recycles timeline rows. Keep only counts and timestamps across scrolls.
export function createXProfileOverlay() {
  let cache = new WeakMap<Element, ReturnType<typeof readPost>>();
  const keys = new WeakMap<Element, string>();
  const samples = new Map<string, Sample>();
  let current: string | null = null;
  let timer: number | undefined;
  let settings: ReturnType<typeof watchOutlierSettings> | undefined;
  let observer: MutationObserver | undefined;
  function clear() {
    cache = new WeakMap();
    samples.clear();
    closeOutlierCard();
    for (const node of document.querySelectorAll(`[${BADGE}]`)) node.remove();
    current = null;
  }
  function scan() {
    timer = undefined;
    if (document.hidden) return;
    const handle = profileHandle(location.pathname);
    const prefs = settings?.current();
    if (current !== handle || !prefs?.showOutlierScores) clear();
    if (!handle || !prefs?.showOutlierScores) return;
    current = handle;
    const visible = [];
    for (const article of document.querySelectorAll(
      '[data-testid="primaryColumn"] article[data-testid="tweet"]',
    )) {
      const post = cache.get(article) ?? readPost(article, handle);
      if (!post) continue;
      cache.set(article, post);
      visible.push(post);
      samples.set(post.sample.id, post.sample);
    }
    const nowMs = Date.now();
    const recent = [...samples.values()].sort(
      (a, b) => b.publishedAtMs - a.publishedAtMs,
    );
    for (const stale of recent.slice(MAX_SAMPLES)) samples.delete(stale.id);
    const metrics = [...samples.values()];
    const baselines = {
      views: postBaseline(
        metrics.filter((s) => s.metric === 'views'),
        handle,
        nowMs,
      ),
      likes: postBaseline(
        metrics.filter((s) => s.metric === 'likes'),
        handle,
        nowMs,
      ),
    };
    const keep = new Set<Element>();
    for (const { group, sample, title } of visible) {
      const baseline = baselines[sample.metric];
      const score = getOutlierMultiple({
        baseline,
        nowMs,
        views: sample.count,
        publishedAtMs: sample.publishedAtMs,
      });
      if (
        !isOutlierShown(score, prefs.minTier) &&
        !(score.state === 'nodata' && prefs.minTier === 'all')
      )
        continue;
      const key = [
        handle,
        sample.id,
        title,
        sample.count,
        sample.metric,
        score.state,
        baseline?.medianViews,
        baseline?.sampleSize,
      ].join(':');
      const old = group.querySelector(`[${BADGE}]`);
      if (old && keys.get(old) === key) {
        keep.add(old);
        continue;
      }
      const host = createOutlierBadge({
        ageText: new Date(sample.publishedAtMs).toLocaleDateString(),
        creator: `@${handle}`,
        noun: 'post',
        platform: 'twitter',
        authorHandle: handle,
        title,
        url: `https://x.com/${handle}/status/${sample.id}`,
        externalIdentity: sample.id,
        metric: sample.metric,
        note:
          sample.metric === 'likes'
            ? 'X hides view counts here. Genfeed compares likes on posts loaded on this profile. Scroll to include more posts.'
            : 'Genfeed compares views on posts loaded on this profile. Scroll to include more posts.',
        views: sample.count,
        score: { ...score, baseline },
      });
      host.setAttribute(BADGE, '');
      keys.set(host, key);
      host.style.flexShrink = '0';
      group.append(host);
      keep.add(host);
    }
    for (const node of document.querySelectorAll(`[${BADGE}]`))
      if (!keep.has(node)) node.remove();
  }
  function schedule() {
    if (timer === undefined) timer = window.setTimeout(scan, 250);
  }
  function refresh() {
    observer?.disconnect();
    cache = new WeakMap();
    window.clearTimeout(timer);
    timer = undefined;
    if (document.hidden) return;
    const handle = profileHandle(location.pathname);
    if (current !== handle || !settings?.current().showOutlierScores) clear();
    if (!handle || !settings?.current().showOutlierScores) return;
    observer?.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-label', 'datetime', 'href'],
    });
    schedule();
  }
  function sync() {
    if (!HOST.test(location.hostname)) return;
    if (!observer) {
      observer = new MutationObserver((records) => {
        for (const record of records)
          if (changesPost(record, cache)) schedule();
      });

      settings = watchOutlierSettings(refresh);
      return;
    }
    refresh();
  }
  function stop() {
    observer?.disconnect();
    settings?.stop();
    window.clearTimeout(timer);
    timer = undefined;
    observer = undefined;
    settings = undefined;
    if (current) clear();
  }
  return { sync, stop };
}
