// @vitest-environment-options {"url":"https://x.com/author"}
import { expect, it, vi } from 'vitest';

vi.mock('~platforms/x-publication-observer', () => ({
  attachXPublicationObserver: () => () => {},
}));
vi.mock('~services/error-tracking.service', () => ({
  initializeErrorTracking: vi.fn(),
}));

it('does not revisit the timeline for unrelated UI churn or hidden tabs', async () => {
  vi.useFakeTimers();
  vi.mocked(chrome.storage.local.get).mockResolvedValue({} as never);
  document.body.innerHTML =
    '<aside></aside><main data-testid="primaryColumn">' +
    '<article data-testid="tweet"><div data-testid="tweetPhoto" style="position:relative"><img src="https://pbs.twimg.com/test"></div></article>'.repeat(
      30,
    ) +
    '</main>';
  const aside = document.querySelector('aside');
  const main = document.querySelector('main');
  if (!aside || !main) throw new Error('Missing timeline');
  const navigation = new EventTarget();
  vi.stubGlobal('navigation', navigation);
  const polls = vi.spyOn(window, 'setInterval');
  await import('../src/content');
  expect(polls).not.toHaveBeenCalled();
  const tick = () => vi.advanceTimersByTimeAsync(450);
  await tick();
  expect(document.getElementsByClassName('genfeed-image-overlay')).toHaveLength(
    30,
  );
  const scans = vi.spyOn(document, 'querySelectorAll');
  const work = () =>
    scans.mock.calls
      .map(([s]) => s)
      .filter((s) => /tweetPhoto|primaryColumn|tweetButton/.test(s));
  for (let i = 0; i < 10; i++) {
    aside.replaceChildren(document.createElement('span'));
    await tick();
  }
  expect.soft(work()).toEqual([]);
  scans.mockClear();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  main.insertAdjacentHTML(
    'beforeend',
    '<article data-testid="tweet"><div role="group"></div><div data-testid="tweetPhoto" style="position:relative"><img src="https://pbs.twimg.com/new"></div></article>',
  );
  await tick();
  expect.soft(work()).toEqual([]);
  expect
    .soft(document.getElementsByClassName('genfeed-image-overlay'))
    .toHaveLength(30);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  await tick();
  expect(document.getElementsByClassName('genfeed-image-overlay')).toHaveLength(
    31,
  );
  main.insertAdjacentHTML(
    'beforeend',
    '<article data-testid="tweet"><div data-testid="tweetPhoto" style="position:relative"><img src="https://pbs.twimg.com/added"></div></article>',
  );
  await tick();
  expect(document.getElementsByClassName('genfeed-image-overlay')).toHaveLength(
    32,
  );
  history.pushState({}, '', '/home');
  navigation.dispatchEvent(new Event('currententrychange'));
  await tick();
  scans.mockClear();
  main.append(document.createElement('span'));
  await tick();
  expect(work()).toEqual([]);
  window.dispatchEvent(new Event('pagehide'));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
