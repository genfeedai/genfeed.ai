import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  extract: vi.fn(),
  sendMessage: vi.fn(),
}));

vi.mock('~platforms/source-capture-extract', () => ({
  extractSourceCapture: mocks.extract,
}));
vi.mock('~platforms/ui/icons', () => ({
  icons: {
    bookmark: '<svg>b</svg>',
    check: '<svg>c</svg>',
    spinner: '<svg>s</svg>',
    x: '<svg>x</svg>',
  },
}));
vi.mock('~utils/logger.util', () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));

import type { PlatformConfig } from '../src/platforms/config';
import {
  attachSourceButton,
  captureXPostImage,
  copyImageToClipboard,
  createImageSourceActions,
  createSourceMenuItem,
  describeSaveOutcome,
  isSourcePage,
  savePageSource,
} from '../src/platforms/source-capture-control';
import { currentToastText } from '../src/platforms/ui/toast';

function stubLocation(href: string): void {
  const url = new URL(href);
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      href: url.href,
      hostname: url.hostname,
      pathname: url.pathname,
      search: url.search,
    },
  });
}

function platform(name: string, actions = '#actions'): PlatformConfig {
  return {
    constructPostUrl: () => 'https://x.com/a/status/1',
    extractPostId: () => '1',
    hostnames: [],
    name,
    platform: name as PlatformConfig['platform'],
    selectors: {
      actionsContainer: actions,
      postContainer: 'article',
      postIdentifier: 'article',
      replyTextarea: 'textarea',
    },
  };
}

const raw = {
  isSelection: false,
  media: [],
  scope: 'page',
  text: 'Post',
  title: 'Post',
  typeHints: [],
  url: 'https://x.com/a/status/1',
};

beforeEach(() => {
  mocks.extract.mockReset().mockReturnValue(raw);
  mocks.sendMessage.mockReset();
  Object.assign(chrome.runtime, { sendMessage: mocks.sendMessage });
  document.body.innerHTML = '<div id="actions"></div>';
});

afterEach(() => {
  stubLocation('https://example.com/');
  vi.useRealTimers();
});

describe('supported source pages', () => {
  it.each([
    ['https://x.com/author/status/123', true],
    ['https://x.com/home', false],
    ['https://www.reddit.com/r/test/comments/abc123/title/', true],
    ['https://www.reddit.com/r/test/', false],
    ['https://www.youtube.com/watch?v=abc123', true],
    ['https://www.youtube.com/shorts/abcdefg', true],
    ['https://www.youtube.com/', false],
    ['https://www.linkedin.com/feed/', false],
    ['https://www.threads.net/@ada', false],
    ['https://www.instagram.com/reels/', false],
    ['https://www.tiktok.com/@ada', false],
    ['https://notthreads.com/@ada/post/123', false],
    ['https://example.com/article', false],
  ])('%s -> %s', (href, expected) => {
    stubLocation(href);
    expect(isSourcePage()).toBe(expected);
  });
});

describe('visible Save source action', () => {
  it.each([
    ['linkedin', 'www.linkedin.com/posts/ada-123'],
    ['linkedin', 'www.linkedin.com/feed/update/urn:li:activity:123/'],
    ['linkedin', 'linkedin.com/pulse/story-123/'],
    ['threads', 'www.threads.com/@ada/post/abc_1'],
    ['threads', 'www.threads.net/t/a-b/'],
    ['instagram', 'www.instagram.com/p/ABC/'],
    ['instagram', 'instagram.com/reel/ABC/'],
    ['instagram', 'www.instagram.com/reels/ABC/'],
    ['tiktok', 'www.tiktok.com/@ada/video/123'],
    ['tiktok', 'www.tiktok.com/@ada/photo/123'],
  ])(
    'offers the %s save action on %s and hides it on navigation home',
    (name, path) => {
      stubLocation(`https://${path}?tracking=1`);
      const row = createSourceMenuItem(platform(name));
      expect(isSourcePage()).toBe(true);
      expect(row?.isAvailable?.()).toBe(true);
      stubLocation(`https://${path.split('/')[0]}/`);
      expect(row?.isAvailable?.()).toBe(false);
    },
  );

  it('adds one labelled button on a supported page and saves only on click', async () => {
    stubLocation('https://x.com/author/status/123');
    mocks.sendMessage.mockResolvedValue({
      data: { deduplicated: false, source: { id: 'csource00000001' } },
      success: true,
    });
    attachSourceButton(platform('twitter'));
    attachSourceButton(platform('twitter'));
    const hosts = document.querySelectorAll('[data-genfeed-source]');
    expect(hosts).toHaveLength(1);
    const button = hosts[0].shadowRoot?.querySelector('button');
    expect(button?.getAttribute('aria-label')).toBe('Save source for later');
    expect(mocks.sendMessage).not.toHaveBeenCalled();

    button?.click();
    await vi.waitFor(() => expect(mocks.sendMessage).toHaveBeenCalled());
    expect(mocks.sendMessage).toHaveBeenCalledWith({
      event: 'importedSourceSave',
      raw,
    });
    expect(mocks.extract).toHaveBeenCalledWith({ scope: 'page' });
    await vi.waitFor(() =>
      expect(currentToastText()).toBe(
        'Saved for later. Nothing was generated.',
      ),
    );
  });

  it('re-enables the button immediately after an error so the user can retry while keeping the error message', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    stubLocation('https://x.com/author/status/123');
    mocks.sendMessage
      .mockResolvedValueOnce({ error: 'Offline', success: false })
      .mockResolvedValueOnce({
        data: { deduplicated: false, source: { id: 'csource00000001' } },
        success: true,
      });

    attachSourceButton(platform('twitter'));
    const button = document
      .querySelector('[data-genfeed-source]')
      ?.shadowRoot?.querySelector('button') as HTMLButtonElement;

    button.click();
    await vi.waitFor(() => expect(button.title).toBe('Offline'));
    expect(button.disabled).toBe(false);

    // Retry immediately before the 3000ms reset window expires.
    button.click();
    await vi.waitFor(() => expect(mocks.sendMessage).toHaveBeenCalledTimes(2));
    await vi.waitFor(() =>
      expect(button.title).toBe('Saved for later. Nothing was generated.'),
    );
    expect(button.disabled).toBe(true);

    // Success display holds for 3000ms, then resets.
    await vi.advanceTimersByTimeAsync(3000);
    expect(button.disabled).toBe(false);
    expect(button.title).toBe('Save source for later');
  });

  it('never starts two concurrent captures while a save is already in flight', async () => {
    let resolveSave: ((value: unknown) => void) | undefined;
    stubLocation('https://x.com/author/status/123');
    mocks.sendMessage.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );

    attachSourceButton(platform('twitter'));
    const button = document
      .querySelector('[data-genfeed-source]')
      ?.shadowRoot?.querySelector('button') as HTMLButtonElement;

    button.click();
    expect(button.disabled).toBe(true);
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);

    resolveSave?.({ error: 'Temporary failure', success: false });
    await vi.waitFor(() => expect(button.disabled).toBe(false));
  });

  it('does not appear on unsupported networks or pages', () => {
    stubLocation('https://x.com/home');
    attachSourceButton(platform('twitter'));
    stubLocation('https://www.linkedin.com/feed/');
    attachSourceButton(platform('linkedin'));
    expect(document.querySelector('[data-genfeed-source]')).toBeNull();
  });

  it('offers a menu row on supported platforms only, and only on a saveable page', () => {
    const row = createSourceMenuItem(platform('twitter'));

    expect(row?.label).toBe('Save source for later');
    stubLocation('https://x.com/author/status/123');
    expect(row?.isAvailable?.()).toBe(true);
    stubLocation('https://x.com/home');
    expect(row?.isAvailable?.()).toBe(false);
    expect(createSourceMenuItem(platform('facebook'))).toBeNull();
    expect(createSourceMenuItem(null)).toBeNull();
  });

  it('reports the save outcome in the menu row', async () => {
    stubLocation('https://x.com/author/status/123');
    mocks.sendMessage.mockResolvedValue({
      data: { deduplicated: true, source: { id: 'csource00000001' } },
      success: true,
    });
    const controls = { reset: vi.fn(), setStatus: vi.fn() };

    await createSourceMenuItem(platform('twitter'))?.run(controls);

    expect(controls.setStatus).toHaveBeenNthCalledWith(1, 'busy', 'Saving...');
    expect(controls.setStatus).toHaveBeenLastCalledWith(
      'done',
      'Already saved. Nothing was changed or generated.',
    );
  });

  it('marks the row as an error when the save fails', async () => {
    stubLocation('https://x.com/author/status/123');
    mocks.sendMessage.mockResolvedValue({ error: 'Offline', success: false });
    const controls = { reset: vi.fn(), setStatus: vi.fn() };

    await createSourceMenuItem(platform('twitter'))?.run(controls);

    expect(controls.setStatus).toHaveBeenLastCalledWith('error', 'Offline');
  });

  it('shows the honest limitation when the page cannot be captured', async () => {
    mocks.extract.mockImplementation(() => {
      throw new Error(
        'This page exceeds the capture limit. Select a shorter passage.',
      );
    });
    await expect(savePageSource()).resolves.toEqual({
      isError: true,
      message: 'This page exceeds the capture limit. Select a shorter passage.',
    });
    expect(mocks.sendMessage).not.toHaveBeenCalled();
  });
});

describe('save outcomes', () => {
  it('distinguishes new, existing, deleted and failed saves', () => {
    expect(
      describeSaveOutcome({
        data: { deduplicated: false, source: {} as never },
        success: true,
      }),
    ).toEqual({
      isError: false,
      message: 'Saved for later. Nothing was generated.',
    });
    expect(
      describeSaveOutcome({ code: 'IMPORTED_SOURCE_DELETED', success: false }),
    ).toEqual({
      isError: true,
      message: 'Deleted earlier. Open the Genfeed panel to save it again.',
    });
    expect(
      describeSaveOutcome({ error: 'Select a brand', success: false }),
    ).toEqual({
      isError: true,
      message: 'Select a brand',
    });
    expect(describeSaveOutcome(undefined).isError).toBe(true);
  });
});

describe('image actions', () => {
  function feedImage(): HTMLImageElement {
    document.body.innerHTML = `<article data-testid="tweet"><div data-testid="User-Name"><a href="/author">Author Name</a></div><div data-testid="tweetText">A launch photo</div><a href="https://x.com/author/status/987"><time>1h</time></a><img id="photo" alt="Launch" src="https://pbs.twimg.com/media/photo.jpg"></article>`;
    return document.querySelector('#photo') as HTMLImageElement;
  }

  it('captures the post an image belongs to, with the image as the chosen media', () => {
    expect(captureXPostImage(feedImage())).toMatchObject({
      authorHandle: 'author',
      canonicalUrl: 'https://x.com/author/status/987',
      externalIdentity: '987',
      host: 'x',
      media: [
        {
          kind: 'image',
          origin: 'selected',
          url: 'https://pbs.twimg.com/media/photo.jpg',
        },
      ],
      scope: 'media',
      text: 'A launch photo',
    });
  });

  it('does not capture an image outside a post', () => {
    document.body.innerHTML =
      '<img id="loose" src="https://pbs.twimg.com/a.jpg">';
    expect(
      captureXPostImage(document.querySelector('#loose') as HTMLImageElement),
    ).toBeNull();
  });

  it('copies the image bytes and saves nothing', async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { write },
    });
    vi.stubGlobal(
      'ClipboardItem',
      class {
        constructor(public items: Record<string, Blob>) {}
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        blob: async () => new Blob(['png'], { type: 'image/png' }),
        ok: true,
      }),
    );
    await copyImageToClipboard('https://pbs.twimg.com/media/photo.jpg');
    expect(write).toHaveBeenCalledTimes(1);
    expect(mocks.sendMessage).not.toHaveBeenCalled();
  });

  it('says plainly when the site does not allow copying', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('CORS')));
    const [copy] = createImageSourceActions(feedImage());
    copy.click();
    await vi.waitFor(() =>
      expect(currentToastText()).toMatch(/does not allow copying/),
    );
    expect(mocks.sendMessage).not.toHaveBeenCalled();
  });

  it('saves the image source only when its button is clicked', async () => {
    mocks.sendMessage.mockResolvedValue({
      data: { deduplicated: false, source: { id: 'csource00000001' } },
      success: true,
    });
    const image = feedImage();
    const [, save] = createImageSourceActions(image);
    expect(mocks.sendMessage).not.toHaveBeenCalled();
    save.click();
    await vi.waitFor(() => expect(mocks.sendMessage).toHaveBeenCalled());
    expect(mocks.sendMessage.mock.calls[0][0]).toMatchObject({
      event: 'importedSourceSave',
      raw: { externalIdentity: '987', scope: 'media' },
    });
  });
});
