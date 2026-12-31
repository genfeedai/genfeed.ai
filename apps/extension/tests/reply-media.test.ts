import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type PlatformConfig, platforms } from '~platforms/config';
import { type ReplyMediaKind, runReplyWithMedia } from '~platforms/reply-media';
import { currentToastText } from '~platforms/ui/toast';

const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';
const POST = `
  <div data-testid="User-Name"><a>Ada Lovelace</a></div>
  <div data-testid="tweetText">We just launched our public API.</div>`;
const X_REPLY_BOX = '<textarea data-testid="tweetTextarea_0"></textarea>';
const X_FILE_INPUT = '<input type="file" data-testid="fileInput">';

// jsdom has no DataTransfer and does not let a script assign `input.files`.
const originalFiles = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype,
  'files',
);
const originalSendMessage = chrome.runtime.sendMessage;

/** Everything the page asked the background for, in order. */
let sent: Array<Record<string, unknown>>;
let handedOver: unknown[];
let isHandOverAllowed: boolean;
let answer: Record<string, unknown>;

function attachedFile(): File | undefined {
  return document.querySelector<HTMLInputElement>('input[type="file"]')
    ?.files?.[0];
}

function textInserted(): unknown[] {
  return sent
    .filter(({ type }) => type === 'CONTENT_INSERTED')
    .map(({ payload }) => payload);
}

/** Runs the menu item and returns the last status its row shows. */
async function run(
  kind: ReplyMediaKind,
  platformName: string,
  platform: PlatformConfig = platforms[platformName],
) {
  const statuses: unknown[][] = [];
  await runReplyWithMedia(kind, {
    controls: {
      reset: () => {
        statuses.push(['idle']);
      },
      setStatus: (...status) => {
        statuses.push(status);
      },
    },
    platform,
    platformName,
  });
  return statuses.at(-1);
}

describe('runReplyWithMedia', () => {
  beforeEach(() => {
    sent = [];
    handedOver = [];
    isHandOverAllowed = true;
    answer = {
      mediaDataUrl: DATA_URL,
      reply: 'Great launch!',
      success: true,
    };
    chrome.runtime.sendMessage = (async (message: Record<string, unknown>) => {
      if (message.event === 'openGeneratedMedia') {
        handedOver.push(message.media);
        return { success: isHandOverAllowed };
      }
      sent.push(message);
      return message.event ? answer : undefined;
    }) as typeof chrome.runtime.sendMessage;
    vi.stubGlobal('fetch', async () => ({ blob: async () => new Blob(['x']) }));
    vi.stubGlobal(
      'DataTransfer',
      class {
        files: File[] = [];
        items = {
          add: (file: File) => {
            this.files.push(file);
          },
        };
      },
    );
    const chosen = new WeakMap<HTMLInputElement, unknown>();
    Object.defineProperty(HTMLInputElement.prototype, 'files', {
      configurable: true,
      get(this: HTMLInputElement) {
        return chosen.get(this) ?? null;
      },
      set(this: HTMLInputElement, value: unknown) {
        chosen.set(this, value);
      },
    });
  });

  afterEach(() => {
    document.body.innerHTML = '';
    chrome.runtime.sendMessage = originalSendMessage;
    if (originalFiles) {
      Object.defineProperty(HTMLInputElement.prototype, 'files', originalFiles);
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('writes the reply, attaches the image and tells the user to review it', async () => {
    document.body.innerHTML = POST + X_REPLY_BOX + X_FILE_INPUT;

    const status = await run('image', 'twitter');

    expect(sent[0]).toMatchObject({
      event: 'generateReplyWithMedia',
      mediaType: 'image',
      platform: 'twitter',
      postAuthor: 'Ada Lovelace',
      postContent: 'We just launched our public API.',
    });
    expect(document.querySelector('textarea')?.value).toBe('Great launch!');
    expect(attachedFile()?.name).toBe('genfeed-image.png');
    expect(textInserted()).toEqual([
      { content: 'Great launch!', success: true },
    ]);
    expect(status).toEqual(['done', 'Ready!']);
    expect(currentToastText()).toBe('Reply and image ready! Review and post.');
    expect(handedOver).toEqual([]);
  });

  it('asks for a five second video and attaches an mp4', async () => {
    document.body.innerHTML = POST + X_REPLY_BOX + X_FILE_INPUT;

    await run('video', 'twitter');

    expect(sent[0]).toMatchObject({
      duration: 5,
      event: 'generateReplyWithVideo',
    });
    expect(attachedFile()?.name).toBe('genfeed-video.mp4');
    expect(currentToastText()).toBe('Reply and video ready! Review and post.');
  });

  it('asks for a reaction image for a GIF, based on the post', async () => {
    document.body.innerHTML = POST + X_REPLY_BOX + X_FILE_INPUT;

    await run('gif', 'twitter');

    expect(sent[0]).toMatchObject({
      imagePrompt: expect.stringContaining('We just launched our public API.'),
      mediaType: 'gif',
    });
    expect(currentToastText()).toBe('Reply and GIF ready! Review and post.');
  });

  it('reports a failed generation and writes nothing', async () => {
    document.body.innerHTML = POST + X_REPLY_BOX + X_FILE_INPUT;
    answer = { error: 'No credits left', success: false };

    const status = await run('image', 'twitter');

    expect(document.querySelector('textarea')?.value).toBe('');
    expect(attachedFile()).toBeUndefined();
    expect(status).toEqual(['error', 'Failed']);
    expect(currentToastText()).toBe('No credits left');
  });

  it('opens a collapsed reply box, and downloads the file when the page cannot take it', async () => {
    document.body.innerHTML = '<div id="simplebox-placeholder"></div>';
    document
      .querySelector('#simplebox-placeholder')
      ?.addEventListener('click', () => {
        document.body.insertAdjacentHTML(
          'beforeend',
          '<div id="contenteditable-root" contenteditable="true"></div>',
        );
      });

    const status = await run('image', 'youtube');

    expect(document.querySelector('#contenteditable-root')?.textContent).toBe(
      'Great launch!',
    );
    expect(handedOver).toEqual([
      { dataUrl: DATA_URL, filename: 'genfeed-image.png' },
    ]);
    expect(currentToastText()).toBe(
      'Reply ready! The image was downloaded - attach it manually.',
    );
    expect(status).toEqual(['done', 'Reply ready']);
  });

  it('downloads the generated file, not an upload, when the reply box is missing', async () => {
    document.body.innerHTML = '<input type="file" accept="image/*">';

    await run('image', 'reddit');

    expect(textInserted()).toEqual([]);
    expect(attachedFile()).toBeUndefined();
    expect(handedOver).toEqual([
      { dataUrl: DATA_URL, filename: 'genfeed-image.png' },
    ]);
    expect(currentToastText()).toContain('Compose box not found');
  });

  it('reports a missing reply box when there is no media and keeps the text', async () => {
    document.body.innerHTML = POST;
    answer = {
      reply: 'Great launch!',
      success: true,
      videoUrl: 'https://cdn.example/v.mp4',
    };

    const status = await run('video', 'twitter');

    expect(handedOver).toEqual([{ url: 'https://cdn.example/v.mp4' }]);
    expect(currentToastText()).toContain('Compose box not found');
    expect(currentToastText()).toContain('Generated reply: Great launch!');
    expect(
      document
        .getElementById('genfeed-toast')
        ?.shadowRoot?.querySelector('[role="alert"]'),
    ).not.toBeNull();
    expect(status).toEqual(['error', 'Reply not inserted']);
  });

  it('opens the generated video link when the media came as a URL only', async () => {
    document.body.innerHTML = POST + X_REPLY_BOX + X_FILE_INPUT;
    answer = {
      reply: 'Great launch!',
      success: true,
      videoUrl: 'https://cdn.example/v.mp4',
    };

    const status = await run('video', 'twitter');

    expect(document.querySelector('textarea')?.value).toBe('Great launch!');
    expect(attachedFile()).toBeUndefined();
    expect(handedOver).toEqual([{ url: 'https://cdn.example/v.mp4' }]);
    expect(status).toEqual(['done', 'Reply ready']);
  });

  it('says where the file is when the browser refuses to hand it over', async () => {
    document.body.innerHTML = POST + X_REPLY_BOX;
    isHandOverAllowed = false;

    await run('image', 'twitter');

    expect(currentToastText()).toBe(
      'Reply ready! The image is in your Genfeed Library.',
    );
  });
});
