import type {
  AskGenfeedPost,
  AskGenfeedResponse,
} from '~models/ask-genfeed.model';
import type { PlatformConfig } from '~platforms/config';
import { readPagePost } from '~platforms/page-post';
import { extractPostContext } from '~platforms/post-context';
import { element, openPanel } from '~platforms/ui/panel';
import { showToast } from '~platforms/ui/toast';
import { ASK_GENFEED_EVENT } from '~services/ask-genfeed-event';

const PANEL_ID = 'genfeed-ask';
const PROMPT_MAX_LENGTH = 4_000;

const ASK_CSS = `
  .prompt {
    box-sizing: border-box; display: block; width: 100%; min-height: 72px; padding: 8px 10px; resize: vertical;
    border: 1px solid var(--border); border-radius: 10px; background: var(--card); color: var(--text);
    font: inherit; font-size: 14px; line-height: 20px;
  }
  .prompt::placeholder { color: var(--muted); }
  .prompt:focus-visible { outline: 2px solid var(--accent); outline-offset: 0; }
  .send {
    display: block; margin: 10px 0 0 auto; padding: 7px 16px; border: 0; border-radius: 9999px;
    background: var(--accent); color: var(--accent-text); font: inherit; font-size: 14px; font-weight: 700; cursor: pointer;
  }
  .send:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .send:disabled { opacity: 0.5; cursor: not-allowed; }
`;

interface AskPostOptions {
  platform: PlatformConfig | null;
  platformName: string;
  /** The post in a feed; without it the request is about the post the page shows. */
  post?: Element;
  /** Used when the page's post cannot be read. */
  postUrl?: string;
}

function readPost({
  platform,
  platformName,
  post,
  postUrl,
}: AskPostOptions): AskGenfeedPost {
  if (post) {
    // Only this post: a photo post without text must not borrow a neighbour's.
    const { author, content } = extractPostContext(platform, post);
    return {
      author,
      platform: platformName,
      text: content,
      url: platform?.readPostUrl?.(post) ?? postUrl,
    };
  }
  const shown = readPagePost(platform);
  return {
    author: shown?.authorHandle ?? shown?.authorName,
    platform: platformName,
    text: shown?.text,
    url: shown?.url ?? postUrl ?? window.location.href,
  };
}

/**
 * A small box where the person writes what they want made from a post. Sending
 * starts one agent thread in their Genfeed account and links to it.
 */
export function openAskGenfeed(
  options: AskPostOptions,
  anchor: Element | null,
): void {
  const post = readPost(options);
  if (!post.text && !post.url) {
    showToast('Could not read this post. Open it and try again.', true);
    return;
  }
  const { dismiss, host, note, panel, showNote } = openPanel({
    anchor,
    css: ASK_CSS,
    id: PANEL_ID,
    note: '',
    title: 'Ask Genfeed',
  });
  const prompt = element('textarea', 'prompt');
  prompt.maxLength = PROMPT_MAX_LENGTH;
  prompt.placeholder = 'Turn this into a carousel';
  prompt.setAttribute('aria-label', 'What should Genfeed make from this post?');
  const send = element('button', 'send', 'Send');
  send.type = 'button';
  send.disabled = true;
  panel.append(prompt, send);
  note.before(prompt);
  prompt.focus();

  // One id per wording: sending the same words again after a failure cannot
  // start a second thread.
  let sentPrompt = '';
  let clientRequestId = '';
  let isSending = false;

  const setSending = (value: boolean): void => {
    isSending = value;
    prompt.readOnly = value;
    send.disabled = value || !prompt.value.trim();
  };

  const showThread = (threadUrl: string): void => {
    showNote('Genfeed is working on it.');
    prompt.remove();
    send.remove();
    const open = element('a', 'open', 'Open thread');
    open.href = threadUrl;
    open.target = '_blank';
    open.rel = 'noopener';
    open.addEventListener('click', () => window.setTimeout(dismiss));
    note.after(open);
    open.focus();
  };

  const fail = (message: string): void => {
    if (!host.isConnected) {
      showToast(message, true);
      return;
    }
    setSending(false);
    showNote(message, true);
  };

  const submit = async (): Promise<void> => {
    const text = prompt.value.trim();
    if (!text || isSending) return;
    if (text !== sentPrompt) {
      sentPrompt = text;
      clientRequestId = crypto.randomUUID();
    }
    setSending(true);
    showNote('Sending…');
    try {
      const response = (await chrome.runtime.sendMessage({
        clientRequestId,
        event: ASK_GENFEED_EVENT,
        post,
        prompt: text,
      })) as AskGenfeedResponse | undefined;
      if (!response?.success || !response.threadUrl) {
        fail(response?.error ?? 'Could not start this in Genfeed. Try again.');
      } else if (host.isConnected) {
        showThread(response.threadUrl);
      } else {
        showToast('Genfeed is working on it. Open Genfeed to see the thread.');
      }
    } catch {
      fail('Could not reach Genfeed. Refresh this tab.');
    }
  };

  prompt.addEventListener('input', () => {
    send.disabled = isSending || !prompt.value.trim();
  });
  prompt.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    void submit();
  });
  send.addEventListener('click', () => void submit());
}
