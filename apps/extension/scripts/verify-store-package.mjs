/**
 * Runs the content script of an unpacked store package on synthetic pages and
 * fails when it scores YouTube, reads YouTube's video tiles, or submits a reply,
 * and when the badges and the reply filling it should have are gone.
 *
 *   node scripts/verify-store-package.mjs <unpacked package directory>
 *
 * Offline: every page is made up here and the background is a stub.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DAY_MS = 86_400_000;
const WAIT_LIMIT_MS = 5000;
/** Long enough for a scan: overlays wait 300 ms before they read the page. */
const QUIET_MS = 1200;
const REPLY = 'Synthetic reply text';
const BADGE = '[data-genfeed-outlier-key], [data-genfeed-x-score]';

const fixture = (name) =>
  readFileSync(
    join(SCRIPT_DIR, '../tests/fixtures/outlier', `${name}.html`),
    'utf8',
  );

const youtubeVideo = (id, views, age) => `
  <yt-lockup-view-model>
    <a href="/watch?v=${id}"><yt-thumbnail-view-model><img alt=""></yt-thumbnail-view-model></a>
    <h3><a href="/watch?v=${id}" title="Video ${id}">Video ${id}</a></h3>
    <yt-content-metadata-view-model><div>
      <span>${views} views</span><span>•</span><span>${age} days ago</span>
    </div></yt-content-metadata-view-model>
  </yt-lockup-view-model>`;

const xPost = (id, views) => `
  <article data-testid="tweet" role="article">
    <div data-testid="User-Name"><a href="/author">@author</a>
      <a href="/author/status/${id}"><time datetime="${new Date(Date.now() - 4 * DAY_MS).toISOString()}"></time></a></div>
    <div data-testid="tweetText">Post ${id}</div>
    <div role="group" aria-label="8 likes, ${views} views"><button data-testid="like"></button></div>
  </article>`;

const PAGES = {
  youtubeChannel: {
    // Seven settled videos and one far above them: the old overlay badged all.
    html: [100, 110, 120, 130, 140, 150, 160, 9000]
      .map((views, index) => youtubeVideo(`vid${index}`, views, 10 + index))
      .join(''),
    url: 'https://www.youtube.com/@synthetic/videos',
  },
  youtubeComment: {
    html: `<div id="simplebox-placeholder">Add a comment</div>
      <div id="box" hidden><div id="contenteditable-root" contenteditable="true"></div>
      <div id="submit-button"><button>Comment</button></div></div>`,
    url: 'https://www.youtube.com/watch?v=synthetic01',
  },
  xProfile: {
    html: `<div data-testid="primaryColumn">${[100, 100, 100, 100, 1400]
      .map((views, index) => xPost(index + 1, views))
      .join('')}</div>`,
    url: 'https://x.com/author',
  },
  xReply: {
    html: `<div data-testid="primaryColumn">${xPost(1, 100)}</div>
      <div data-testid="tweetTextarea_0" contenteditable="true" role="textbox"></div>
      <button data-testid="tweetButtonInline">Reply</button>`,
    url: 'https://x.com/author/status/1',
  },
  instagram: {
    html: fixture('instagram-reels-tab'),
    url: 'https://www.instagram.com/creator/reels/',
  },
  tiktok: {
    html: fixture('tiktok-profile'),
    url: 'https://www.tiktok.com/@creator',
  },
};

const YOUTUBE_TILE =
  /yt-(?:lockup|content-metadata|thumbnail)-view-model|ytd-(?:rich|grid|video)/;

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

async function until(check) {
  const deadline = Date.now() + WAIT_LIMIT_MS;
  while (!check() && Date.now() < deadline) await pause(25);
  return Boolean(check());
}

function contentScripts(root) {
  const manifest = JSON.parse(
    readFileSync(join(root, 'manifest.json'), 'utf8'),
  );
  const files = new Set(
    (manifest.content_scripts ?? []).flatMap((entry) => entry.js ?? []),
  );
  if (files.size === 0) throw new Error('The package has no content script.');
  return [...files].map((file) => readFileSync(join(root, file), 'utf8'));
}

function chromeStub(listeners, messages) {
  const event = () => ({
    addListener() {},
    hasListener: () => false,
    removeListener() {},
  });
  const storage = () => ({
    async get(keys, callback) {
      const answer =
        keys && typeof keys === 'object' && !Array.isArray(keys)
          ? { ...keys }
          : {};
      callback?.(answer);
      return answer;
    },
    async remove() {},
    async set() {},
  });
  return {
    runtime: {
      getManifest: () => ({ version: '0.0.0' }),
      getURL: (path) => `chrome-extension://package-probe/${path}`,
      id: 'package-probe',
      onMessage: { ...event(), addListener: (fn) => listeners.push(fn) },
      async sendMessage(message, callback) {
        messages.push(message);
        // Only the baseline request names creators; every one gets a baseline.
        const answer = Array.isArray(message?.handles)
          ? {
              data: message.handles.map((handle) => ({
                handle,
                medianViews: 1000,
                platform: message.platform,
                sampleSize: 20,
              })),
              success: true,
            }
          : { error: 'No background here.', success: false };
        callback?.(answer);
        return answer;
      },
    },
    storage: {
      local: storage(),
      onChanged: event(),
      session: storage(),
      sync: storage(),
    },
  };
}

/** Notes every read of a YouTube video tile, by selector or by its text. */
function watchTileReads(window) {
  const reads = [];
  for (const type of ['Document', 'DocumentFragment', 'Element']) {
    const prototype = window[type].prototype;
    for (const method of ['querySelector', 'querySelectorAll']) {
      const original = prototype[method];
      prototype[method] = function (selector) {
        if (YOUTUBE_TILE.test(selector)) reads.push(`${method}(${selector})`);
        return original.call(this, selector);
      };
    }
  }
  const text = Object.getOwnPropertyDescriptor(
    window.Node.prototype,
    'textContent',
  );
  Object.defineProperty(window.Node.prototype, 'textContent', {
    ...text,
    get() {
      if (
        this.nodeType === 1 &&
        this.parentElement?.closest('yt-content-metadata-view-model')
      ) {
        reads.push(`textContent of <${this.localName}> in a video tile`);
      }
      return text.get.call(this);
    },
  });
  return reads;
}

async function open(scripts, page) {
  const errors = [];
  const listeners = [];
  const messages = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error) => errors.push(error.message));
  const dom = new JSDOM(
    `<!doctype html><html><head></head><body>${page.html}</body></html>`,
    {
      pretendToBeVisual: true,
      runScripts: 'outside-only',
      url: page.url,
      virtualConsole,
    },
  );
  const { window } = dom;
  const { document } = window;
  window.chrome = chromeStub(listeners, messages);
  window.fetch = async () => {
    throw new Error('The content script must not use the network.');
  };
  window.matchMedia = (media) => ({
    addEventListener() {},
    matches: false,
    media,
    removeEventListener() {},
  });
  // JSDOM has no editing commands; a browser types over the selection.
  document.execCommand = (command, _ui, value) => {
    const selection = window.getSelection();
    if (command !== 'insertText' || !selection?.rangeCount) return false;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    range.insertNode(document.createTextNode(value));
    return true;
  };
  const submits = [];
  for (const button of document.querySelectorAll('button')) {
    button.addEventListener('click', () => submits.push(button.outerHTML));
  }
  document
    .querySelector('#simplebox-placeholder')
    ?.addEventListener('click', () => {
      document.querySelector('#box').hidden = false;
    });
  const tileReads = watchTileReads(window);
  for (const script of scripts) window.eval(script);
  return {
    badges: () => document.querySelectorAll(BADGE).length,
    close: () => window.close(),
    document,
    errors,
    fill: () =>
      new Promise((done) => {
        for (const listener of listeners) {
          listener({ content: REPLY, type: 'INSERT_CONTENT' }, {}, done);
        }
        setTimeout(() => done(null), WAIT_LIMIT_MS);
      }),
    messages,
    started: () =>
      until(() => messages.some(({ type }) => type === 'PLATFORM_DETECTED')),
    submits,
    tileReads,
  };
}

/** Every problem found in the package, as sentences; empty when it is good. */
export async function verifyStorePackage(root) {
  const scripts = contentScripts(root);
  const problems = [];
  const run = async (name, check) => {
    const page = await open(scripts, PAGES[name]);
    const report = (problem) => problems.push(`${name}: ${problem}`);
    try {
      if (!(await page.started())) report('the content script did not start');
      await check(page, report);
      for (const error of page.errors) report(error);
    } finally {
      page.close();
    }
  };

  await run('youtubeChannel', async (page, report) => {
    await pause(QUIET_MS);
    // A grid that grows, as it does on scroll, must not wake a scan either.
    page.document.body.insertAdjacentHTML(
      'beforeend',
      youtubeVideo('later', 5000, 30),
    );
    await pause(QUIET_MS);
    if (page.badges() > 0) report(`shows ${page.badges()} outlier badges`);
    if (page.tileReads.length > 0) {
      report(
        `reads the video tiles: ${[...new Set(page.tileReads)].join('; ')}`,
      );
    }
    if (page.messages.some((message) => Array.isArray(message?.handles))) {
      report('asks for a creator baseline');
    }
  });

  for (const name of ['xProfile', 'instagram', 'tiktok']) {
    await run(name, async (page, report) => {
      if (!(await until(() => page.badges() > 0)))
        report('has no outlier badges');
    });
  }

  for (const [name, box] of [
    ['youtubeComment', '#contenteditable-root'],
    ['xReply', '[data-testid="tweetTextarea_0"]'],
  ]) {
    await run(name, async (page, report) => {
      const result = await page.fill();
      const text = page.document.querySelector(box).textContent;
      if (!result?.success || !text.includes(REPLY)) {
        report(`did not fill the reply box (${result?.error ?? 'no answer'})`);
      }
      await pause(QUIET_MS);
      if (page.submits.length > 0) report('pressed a button on the page');
    });
  }
  return problems;
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const root = process.argv[2];
  if (!root) throw new Error('Pass the unpacked store package directory.');
  const problems = await verifyStorePackage(resolve(root));
  for (const problem of problems) console.error(`✗ ${problem}`);
  if (problems.length === 0) {
    console.log(
      'Store package behaves: no YouTube scoring, badges and reply filling work.',
    );
  }
  process.exit(problems.length === 0 ? 0 : 1);
}
