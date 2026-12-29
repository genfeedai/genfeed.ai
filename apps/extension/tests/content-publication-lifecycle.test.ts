// @vitest-environment-options {"url":"https://x.com/home"}
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest';

vi.mock('~services/error-tracking.service', () => ({
  initializeErrorTracking: () => undefined,
}));

const HOME = readFileSync(
  resolve(process.cwd(), 'tests/fixtures/publication-capture/x-home.html'),
  'utf8',
);

const originalSend = chrome.runtime.sendMessage;
const savedLocation = location;
let sent: Array<{ event?: string; payload?: { url?: string }; type?: string }>;
let windowListeners: MockInstance<typeof window.addEventListener>;
let documentListeners: MockInstance<typeof document.addEventListener>;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  sent = [];
  document.body.innerHTML = HOME;
  history.replaceState(null, '', '/home');
  windowListeners = vi.spyOn(window, 'addEventListener');
  documentListeners = vi.spyOn(document, 'addEventListener');
  chrome.runtime.sendMessage = (async (message: (typeof sent)[number]) => {
    sent.push(message);
    return {
      data: {
        confirmed: null,
        enabled: false,
        kind: 'context',
        pending: null,
        scope: null,
      },
      success: true,
    };
  }) as typeof chrome.runtime.sendMessage;
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.dispatchEvent(new Event('pagehide'));
  // Each test loads the content script again, so the last one must let go.
  for (const [event, listener, options] of windowListeners.mock.calls)
    window.removeEventListener(event, listener, options);
  for (const [event, listener, options] of documentListeners.mock.calls)
    document.removeEventListener(event, listener, options);
  chrome.runtime.sendMessage = originalSend;
  document.body.innerHTML = '';
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const contextReads = () =>
  sent.filter(({ event }) => event === 'publicationCaptureContext').length;
const reportedPages = () =>
  sent
    .filter(({ type }) => type === 'PLATFORM_DETECTED')
    .map(({ payload }) => payload?.url);

async function openPage(): Promise<void> {
  await import('../src/content');
  await vi.advanceTimersByTimeAsync(0);
}

/** Every observer that is still attached reads the recording context when the page gets focus. */
async function observersOnPage(): Promise<number> {
  const before = contextReads();
  window.dispatchEvent(new Event('focus'));
  await vi.advanceTimersByTimeAsync(0);
  return contextReads() - before;
}

async function navigate(path: string, replace = false): Promise<void> {
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  await vi.advanceTimersByTimeAsync(400);
}

function goTo(href: string): void {
  if (href === savedLocation.href) vi.unstubAllGlobals();
  else vi.stubGlobal('location', new URL(href));
  window.dispatchEvent(new PopStateEvent('popstate'));
}

describe('publication recording while the content script lives on a page', () => {
  it('starts one observer on X, which reads the recording context', async () => {
    await openPage();

    expect(contextReads()).toBe(1);
    expect(await observersOnPage()).toBe(1);
  });

  it('stops when the tab leaves X and starts one fresh observer on return', async () => {
    await openPage();
    const startedWith = contextReads();

    goTo('https://example.invalid/home');
    expect(await observersOnPage()).toBe(0);

    goTo(savedLocation.href);
    await vi.advanceTimersByTimeAsync(0);
    expect(contextReads()).toBe(startedWith + 1);
    expect(await observersOnPage()).toBe(1);

    await vi.advanceTimersByTimeAsync(400);
    expect(await observersOnPage()).toBe(1);
  });

  it('keeps the same observer through a quick trip to another X page', async () => {
    await openPage();

    history.pushState(null, '', '/notifications');
    window.dispatchEvent(new PopStateEvent('popstate'));
    history.pushState(null, '', '/home');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.advanceTimersByTimeAsync(400);

    expect(contextReads()).toBe(1);
    expect(await observersOnPage()).toBe(1);
  });

  it('keeps the same observer across every way X changes its address', async () => {
    await openPage();

    await navigate('/home?tab=following');
    await navigate('/author/status/123');
    await navigate('/notifications', true);
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.advanceTimersByTimeAsync(400);
    await navigate('/home');

    expect(contextReads()).toBe(1);
    expect(await observersOnPage()).toBe(1);
  });

  it('reports each new address to the side panel once', async () => {
    await openPage();

    await navigate('/home?tab=following');
    await navigate('/home/#compose', true);
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.advanceTimersByTimeAsync(400);

    expect(reportedPages()).toEqual([
      'https://x.com/home',
      'https://x.com/home?tab=following',
      'https://x.com/home/#compose',
    ]);
  });

  it('stops when the page is hidden for good and starts again if it is restored', async () => {
    await openPage();

    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pagehide'));
    expect(await observersOnPage()).toBe(0);

    await navigate('/notifications');
    expect(await observersOnPage()).toBe(1);
  });

  it.each(['https://evil.example/home', 'http://x.com/home'])(
    'never records on %s',
    async (href) => {
      vi.stubGlobal('location', new URL(href));

      await openPage();

      expect(contextReads()).toBe(0);
      expect(await observersOnPage()).toBe(0);
    },
  );
});
