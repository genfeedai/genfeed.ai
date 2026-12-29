// @vitest-environment-options {"url":"https://x.com/home"}
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openAskGenfeed } from '~platforms/ask-genfeed';
import { platforms } from '~platforms/config';
import { watchPostHover } from '~platforms/post-hover-action';
import { currentToastText } from '~platforms/ui/toast';

const THREAD_URL = 'https://app.genfeed.ai/acme/~/agent/t1';
const send = vi.mocked(chrome.runtime.sendMessage);

function tweet(id: number, text: string): string {
  return `<article data-testid="tweet"><div data-testid="User-Name"><a>Author ${id}</a></div><a href="/user${id}/status/${id}"><time></time></a><div data-testid="tweetText">${text}</div></article>`;
}

function panel(): ShadowRoot {
  const root = document.getElementById('genfeed-ask')?.shadowRoot;
  if (!root) throw new Error('No ask panel');
  return root;
}

function find<T extends Element>(selector: string): T {
  const found = panel().querySelector<T>(selector);
  if (!found) throw new Error(`No ${selector}`);
  return found;
}

function type(text: string): void {
  const prompt = find<HTMLTextAreaElement>('textarea');
  prompt.value = text;
  prompt.dispatchEvent(new Event('input', { bubbles: true }));
}

const pressSend = (): void => find<HTMLButtonElement>('.send').click();
const sent = () =>
  send.mock.calls.map(
    ([message]) => message as unknown as Record<string, unknown>,
  );

function openOn(index: number): void {
  openAskGenfeed(
    {
      platform: platforms.twitter,
      platformName: 'twitter',
      post: document.querySelectorAll('article')[index],
    },
    null,
  );
}

describe('Ask Genfeed about a post', () => {
  beforeEach(() => {
    send.mockReset();
    document.body.innerHTML = tweet(1, 'First post') + tweet(2, 'Second post');
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('sends only after the person writes a request, with the post they picked', async () => {
    send.mockResolvedValue({ success: true, threadUrl: THREAD_URL } as never);
    openOn(1);
    pressSend();
    expect(send).not.toHaveBeenCalled();

    type('  Turn this into a carousel ');
    pressSend();

    await vi.waitFor(() => expect(panel().querySelector('a')).not.toBeNull());
    expect(sent()).toEqual([
      {
        clientRequestId: expect.any(String),
        event: 'askGenfeed',
        post: {
          author: 'Author 2',
          platform: 'twitter',
          text: 'Second post',
          url: 'https://x.com/user2/status/2',
        },
        prompt: 'Turn this into a carousel',
      },
    ]);
    expect(find<HTMLAnchorElement>('a').href).toBe(THREAD_URL);
    expect(panel().querySelector('textarea')).toBeNull();
  });

  it('sends one request however often Send is pressed', async () => {
    send.mockReturnValue(new Promise(() => {}) as never);
    openOn(0);
    type('Write a reply');
    pressSend();
    pressSend();
    find('textarea').dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }),
    );

    expect(send).toHaveBeenCalledOnce();
  });

  it('keeps the request id when the same words are retried, and changes it with the words', async () => {
    send.mockResolvedValue({
      error: 'Server is busy.',
      success: false,
    } as never);
    openOn(0);
    type('Write a reply');
    for (const count of [1, 2]) {
      pressSend();
      await vi.waitFor(() => {
        expect(send).toHaveBeenCalledTimes(count);
        expect(find('[role="alert"]').textContent).toBe('Server is busy.');
      });
    }
    type('Write a thread');
    pressSend();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3));

    const ids = sent().map((message) => message.clientRequestId);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it('explains an extension that was updated under the open tab', async () => {
    send.mockRejectedValue(new Error('Extension context invalidated.'));
    openOn(0);
    type('Write a reply');
    pressSend();

    await vi.waitFor(() =>
      expect(find('[role="alert"]').textContent).toBe(
        'Could not reach Genfeed. Refresh this tab.',
      ),
    );
    expect(find<HTMLTextAreaElement>('textarea').value).toBe('Write a reply');
  });

  it('reports a failure after the box was closed', async () => {
    let reject: (reason: Error) => void = () => {};
    send.mockReturnValue(
      new Promise((_, fail) => {
        reject = fail;
      }) as never,
    );
    openOn(0);
    type('Write a reply');
    pressSend();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.getElementById('genfeed-ask')).toBeNull();
    reject(new Error('gone'));

    await vi.waitFor(() =>
      expect(currentToastText()).toContain('Could not reach Genfeed'),
    );
  });

  it('keeps typed keys away from the site’s shortcuts', () => {
    const shortcut = vi.fn();
    document.addEventListener('keydown', shortcut);
    openOn(0);
    find('textarea').dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, composed: true, key: 'l' }),
    );
    document.removeEventListener('keydown', shortcut);

    expect(shortcut).not.toHaveBeenCalled();
  });
});

describe('the button on the post under the pointer', () => {
  const button = () => document.getElementById('genfeed-ask-button');
  const over = (target: Element): void => {
    target.dispatchEvent(new Event('pointerover', { bubbles: true }));
  };
  let stop = (): void => {};

  beforeEach(() => {
    send.mockReset();
    document.body.innerHTML = `<aside></aside>${Array.from({ length: 200 }, (_, i) => tweet(i + 1, `Post ${i + 1}`)).join('')}`;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(100, 100, 600, 300),
    );
  });
  afterEach(() => {
    stop();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('touches no post until the pointer reaches one, then moves one button', () => {
    const queries = [
      vi.spyOn(Element.prototype, 'querySelector'),
      vi.spyOn(Element.prototype, 'querySelectorAll'),
      vi.spyOn(document, 'querySelectorAll'),
    ];
    const rects = vi.mocked(Element.prototype.getBoundingClientRect);
    stop = watchPostHover(platforms.twitter, 'twitter');

    expect(button()).toBeNull();
    expect(rects).not.toHaveBeenCalled();

    const posts = document.getElementsByTagName('article');
    for (const post of posts) {
      over(post);
      for (const child of post.children) over(child);
    }

    expect(rects).toHaveBeenCalledTimes(posts.length);
    for (const query of queries) expect(query).not.toHaveBeenCalled();
    expect(document.getElementsByTagName('article')[0].children).toHaveLength(
      3,
    );
    expect(button()?.hidden).toBe(false);
  });

  it('opens the box for the post it is on', async () => {
    send.mockResolvedValue({ success: true, threadUrl: THREAD_URL } as never);
    stop = watchPostHover(platforms.twitter, 'twitter');
    over(document.getElementsByTagName('article')[41].children[2]);
    button()?.shadowRoot?.querySelector('button')?.click();
    type('Turn this into a carousel');
    pressSend();

    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(sent()[0].post).toMatchObject({
      text: 'Post 42',
      url: 'https://x.com/user42/status/42',
    });
  });

  it('hides when the pointer leaves the posts, on scroll, and when stopped', () => {
    stop = watchPostHover(platforms.twitter, 'twitter');
    const [post] = document.getElementsByTagName('article');
    const aside = document.getElementsByTagName('aside')[0];
    over(post);
    over(aside);
    expect(button()?.hidden).toBe(true);
    over(post);
    expect(button()?.hidden).toBe(false);
    document.dispatchEvent(new Event('scroll'));
    expect(button()?.hidden).toBe(true);
    stop();
    expect(button()).toBeNull();
    over(post);
    expect(button()).toBeNull();
  });
});
