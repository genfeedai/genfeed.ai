// @vitest-environment-options {"url":"https://x.com/author"}
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createXProfileOverlay,
  profileHandle,
} from '~platforms/outlier/x-profile-overlay';
import {
  buildSourceSnapshot,
  isRawSourceCapture,
} from '~platforms/source-capture-snapshot';

let overlay: ReturnType<typeof createXProfileOverlay>;
const settled = () => vi.advanceTimersByTimeAsync(350);
const posts = () =>
  [...document.querySelectorAll('[data-genfeed-x-score]')].map((host) =>
    host.shadowRoot?.querySelector('button'),
  );
function row(id: number, views: number, handle = 'author', age = 4) {
  const date = new Date(Date.now() - age * 86400000).toISOString();
  return `<article data-testid="tweet" role="article"><div data-testid="User-Name"><a href="/${handle}">@${handle}</a><a href="/${handle}/status/${id}"><time datetime="${date}"></time></a></div>
<div data-testid="tweetText">Post ${id}</div><div role="link"><div data-testid="tweetText">Other text</div></div>
<div role="group" aria-label="8 likes, ${views} views"><button data-testid="like"></button></div></article>`;
}
const timeline = (html: string) => {
  document.body.innerHTML = `<div data-testid="primaryColumn">${html}</div>`;
};
beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState({}, '', '/Author');
  overlay = createXProfileOverlay();
  vi.mocked(chrome.storage.local.get).mockResolvedValue({} as never);
  vi.mocked(chrome.runtime.sendMessage)
    .mockReset()
    .mockResolvedValue({ success: true } as never);
});
afterEach(() => {
  overlay.stop();
  vi.useRealTimers();
  document.body.replaceChildren();
});
it.each([
  '/home',
  '/author/status/1',
  '/explore',
  '/notifications',
  '/author/with_replies',
  '/search',
])('skips %s', (path) => expect(profileHandle(path)).toBeNull());
it('uses unique mature posts across recycled rows and forgets the sample on navigation', async () => {
  timeline(
    [1, 2, 3, 4].map((i) => row(i, 100)).join('') +
      row(99, 200, 'other') +
      row(98, 800).replace(
        '<div',
        '<span data-testid="socialContext">Pinned</span><div',
      ),
  );
  overlay.sync();
  await settled();
  expect(posts().map((p) => p?.textContent)).toEqual(['—', '—', '—', '—']);
  timeline(row(4, 100) + row(5, 1400) + row(6, 23, 'author', 1));
  await settled();
  expect(posts().map((p) => p?.textContent)).toEqual(['1.0x', '14x', 'New']);
  expect(posts()[1]?.dataset.tier).toBe('breakout');
  window.history.replaceState({}, '', '/other');
  timeline(row(7, 450, 'other'));
  overlay.sync();
  await settled();
  expect(posts().map((p) => p?.textContent)).toEqual(['—']);
  window.history.replaceState({}, '', '/home');
  overlay.sync();
  await settled();
  expect(posts()).toHaveLength(0);
});
it('filters by tier and routes only the clicked X post to Save and Remix', async () => {
  vi.mocked(chrome.storage.local.get).mockResolvedValue({
    'genfeed-settings': { outlierMinTier: 'outlier' },
  } as never);
  timeline([100, 100, 100, 100, 400].map((v, i) => row(i + 1, v)).join(''));
  overlay.sync();
  await settled();
  expect(posts()).toHaveLength(1);
  posts()[0]?.click();
  const actions =
    document.body.lastElementChild?.shadowRoot?.querySelectorAll('button');
  expect(actions?.length).toBe(2);
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  actions?.[0].click();
  await settled();
  const message: unknown = vi.mocked(chrome.runtime.sendMessage).mock
    .calls[0][0];
  if (!message || typeof message !== 'object' || !('raw' in message))
    throw new Error('Missing capture');
  const { raw } = message;
  if (!isRawSourceCapture(raw)) throw new Error('Invalid capture');
  expect(raw).toMatchObject({
    text: 'Post 5',
    host: 'x',
    media: [],
    externalIdentity: '5',
  });
  expect(buildSourceSnapshot({ raw }).canonicalUrl).toBe(
    'https://x.com/author/status/5',
  );
  actions?.[1].click();
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
    event: 'SHORTCUT_REMIX',
    payload: {
      author: '@author',
      platform: 'twitter',
      content: 'Post 5',
      url: 'https://x.com/author/status/5',
    },
  });
});

it('respects disabled scores', async () => {
  vi.mocked(chrome.storage.local.get).mockResolvedValue({
    'genfeed-settings': { showOutlierScores: false },
  } as never);
  timeline(row(1, 100));
  overlay.sync();
  await settled();
  expect(posts()).toHaveLength(0);
});
it('does not count likes as views and reads compact analytics links', async () => {
  const hidden = row(7, 25).replace('8 likes, 25 views', '8 likes');
  const compact = row(8, 50)
    .replace('8 likes, 50 views', '8 likes')
    .replace(
      '</button>',
      '</button><a href="/author/status/8/analytics">1.2K</a>',
    );
  timeline([1, 2, 3, 4].map((i) => row(i, 100)).join('') + hidden + compact);
  overlay.sync();
  await settled();
  expect(posts()).toHaveLength(5);
  expect(posts().at(-1)?.textContent).toBe('12x');
});

it('labels hidden-view comparisons by likes and never blends them with views', async () => {
  const rows = [50, 50, 50, 50, 200].map((v, i) =>
    row(i + 1, 0)
      .replace('8 likes, 0 views', 'likes')
      .replace(
        'data-testid="like"',
        `data-testid="like" aria-label="${v} Likes. Like"`,
      ),
  );
  timeline(rows.join('') + row(8, 9999));
  overlay.sync();
  await settled();
  expect(posts().at(-1)?.textContent).toBe('—');
  expect(posts()[4]?.textContent).toBe('4.0x likes');
  posts()[4]?.click();
  expect(document.body.lastElementChild?.shadowRoot?.textContent).toContain(
    '200 likes',
  );
});

it('refreshes only changed posts and updates scores on recycled rows', async () => {
  timeline([1, 2, 3, 4, 5].map((i) => row(i, 100)).join(''));
  overlay.sync();
  await settled();
  const rows = document.querySelectorAll('article');
  const untouched = vi.spyOn(rows[0], 'querySelectorAll');
  rows[4]
    .querySelector('[role="group"]')
    ?.setAttribute('aria-label', '12 likes, 400 views');
  await settled();
  expect(posts().at(-1)?.textContent).toBe('4.0x');
  expect(untouched).not.toHaveBeenCalled();
  untouched.mockRestore();
});
