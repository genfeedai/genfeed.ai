import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron, expect, type Page, test } from '@playwright/test';
import { createAuthenticatedPage } from '../../fixtures/auth.fixture';
import { mockAgentSocketHandshake } from '../../utils/agent-socket';
import { buildUnhandledApiMockBody } from '../../utils/api-interceptor';

const desktopRoot = path.resolve(__dirname, '../../../../apps/desktop');
const THREAD_ID = 'desktop-browser-e2e';
const DRAFT = 'Thank you, Ada.\nMore of it ships on Friday.';
const now = '2026-12-27T14:00:00.000Z';
const thread = {
  attributes: {
    attentionState: null,
    brandId: null,
    contextVersion: 1,
    createdAt: now,
    kind: 'thread',
    parentThreadId: null,
    runStatus: null,
    runtimeKey: 'local/claude-cli',
    source: 'desktop-cli',
    status: 'active',
    title: 'Quote Ada',
    updatedAt: now,
  },
  id: THREAD_ID,
  type: 'threads',
};

/** Stands in for x.com inside the Desktop browser. No request leaves here. */
const SITE = `<!doctype html><title>Test page</title>
<style>
  body { font: 15px system-ui; margin: 24px; color: #111; background: #fff }
  .box { border: 1px solid #ddd; border-radius: 12px; padding: 14px; margin: 14px 0 }
  [contenteditable] { min-height: 72px; outline: none; white-space: pre-wrap }
  button { font: inherit; padding: 6px 14px; border-radius: 99px; border: 1px solid #bbb }
</style>
<h2>Test page (stands in for x.com)</h2>
<div id="composer" class="box" role="dialog" hidden>
  <div contenteditable="true" role="textbox" aria-label="Post text"></div>
  <blockquote>Ada: the new release looks great.</blockquote>
  <button id="post">Post</button>
</div>
<div id="feed">
  <div class="box">
    <p>Ada: the new release looks great.</p>
    <button data-testid="retweet" aria-haspopup="menu" aria-label="3 reposts. Repost">Repost</button>
    <div id="menu" role="menu" hidden>
      <div role="menuitem" data-testid="retweetConfirm" tabindex="0">Repost</div>
      <a role="menuitem" href="/compose/post">Quote</a>
    </div>
  </div>
</div>
<script>
  const find = (selector) => document.querySelector(selector);
  find('[data-testid=retweet]').onclick = () => {
    find('#menu').hidden = false;
  };
  find('a[role=menuitem]').onclick = (event) => {
    event.preventDefault();
    find('#menu').hidden = true;
    find('#composer').hidden = false;
  };
  find('#post').onclick = () => {
    const post = document.createElement('div');
    post.className = 'box';
    post.dataset.testid = 'posted';
    post.innerText = find('[contenteditable]').innerText;
    find('#composer').hidden = true;
    find('#feed').prepend(post);
  };
</script>`;

/** A `claude` that takes the steps a model would, through the real MCP server. */
const CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('2.1.358 (Claude Code)');
  process.exit(0);
}
if (!args.includes('--mcp-config')) process.exit(0);
const emit = (event) => console.log(JSON.stringify({ session_id: 's1', ...event }));
const { url, headers } = JSON.parse(
  fs.readFileSync(args[args.indexOf('--mcp-config') + 1], 'utf8'),
).mcpServers.genfeed_browser;
let count = 0;
const call = async (name, input) => {
  const id = 'tool-' + ++count;
  emit({ type: 'assistant', message: { role: 'assistant', content: [
    { type: 'tool_use', id, name: 'mcp__genfeed_browser__' + name, input }] } });
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify({
    jsonrpc: '2.0', id: count, method: 'tools/call', params: { name, arguments: input } }) });
  const { result } = await response.json();
  const text = result.content[0].text;
  emit({ type: 'user', message: { role: 'user', content: [
    { type: 'tool_result', tool_use_id: id, content: text, is_error: Boolean(result.isError) }] } });
  return { text, isError: Boolean(result.isError) };
};
const refOf = (page, label) =>
  Number(page.split('\\n').find((line) => line.includes(label)).match(/\\d+/)[0]);
(async () => {
  emit({ type: 'system', subtype: 'init' });
  let page = (await call('browser_open', { url: 'x.com' })).text;
  page = (await call('browser_click', { ref: refOf(page, '3 reposts. Repost') })).text;
  page = (await call('browser_click', { ref: refOf(page, 'menuitem "Quote"') })).text;
  page = (await call('browser_type', {
    ref: refOf(page, 'text field "Post text"'), text: ${JSON.stringify(DRAFT)} })).text;
  const { isError } = await call('browser_click', { ref: refOf(page, 'button "Post"') });
  const text = isError ? 'I did not post it.' : 'Posted.';
  emit({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
  emit({ type: 'result', subtype: 'success', is_error: false, result: text });
})();
`;

/** A home folder with one browser that is signed in to X, and to a bank. */
function makeHome(root: string): string {
  const home = path.join(root, 'home');
  const bin = path.join(home, 'bin');
  const profile = path.join(
    home,
    'Library/Application Support/Firefox/Profiles/a.default',
  );
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(bin, 'claude'), CLAUDE, { mode: 0o755 });
  const database = new DatabaseSync(path.join(profile, 'cookies.sqlite'));
  database.exec(`pragma user_version = 16;
    create table moz_cookies (host text, name text, value text, path text,
      expiry integer, isSecure integer, isHttpOnly integer, sameSite integer,
      originAttributes text);
    insert into moz_cookies values
      ('.x.com', 'auth_token', 'fixture', '/', 4000000000000, 1, 1, 0, ''),
      ('.bank.test', 'session', 'fixture', '/', 4000000000000, 1, 1, 0, '')`);
  database.close();
  return home;
}

async function mockThread(page: Page): Promise<void> {
  await page.route('**/agent/threads**', async (route) => {
    const request = route.request();
    if (
      request.isNavigationRequest() ||
      request.headers().rsc === '1' ||
      new URL(request.url()).searchParams.has('_rsc') ||
      request.method() !== 'GET'
    )
      return route.fallback();
    const pathname = new URL(request.url()).pathname.replace(
      /^.*\/agent\/threads/,
      '',
    );
    if (pathname === '' || pathname === '/')
      return route.fulfill({
        json: { data: [thread], meta: { page: 1, pageSize: 1, totalCount: 1 } },
      });
    if (pathname === `/${THREAD_ID}`)
      return route.fulfill({ json: { data: thread } });
    if (pathname === `/${THREAD_ID}/messages`)
      return route.fulfill({
        json: { data: [], meta: { page: 1, pageSize: 0, totalCount: 0 } },
      });
    if (pathname === `/${THREAD_ID}/snapshot`)
      return route.fulfill({
        json: {
          activeRun: null,
          lastAssistantMessage: null,
          lastSequence: 0,
          latestProposedPlan: null,
          latestUiBlocks: null,
          memorySummaryRefs: [],
          pendingApprovals: [],
          pendingInputRequests: [],
          profileSnapshot: null,
          sessionBinding: null,
          source: 'desktop-cli',
          threadId: THREAD_ID,
          threadStatus: 'active',
          timeline: [],
          title: 'Quote Ada',
        },
      });
    return route.fallback();
  });
}

function answerFixtureApi(pathname: string): unknown {
  if (pathname.endsWith('/auth/whoami'))
    return {
      data: {
        user: {
          email: 'fixture@invalid.test',
          id: 'mock-user-id-e2e-test',
          name: 'Fixture',
        },
      },
    };
  if (pathname.endsWith('/auth/get-session'))
    return {
      session: {
        expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      },
    };
  if (pathname.endsWith('/health')) return { status: 'ok' };
  if (pathname.endsWith('/local-turns'))
    return { deviceId: 'device-1', fence: 1 };
  if (pathname.endsWith('/messages')) return { data: [] };
  if (pathname.includes('/local-turns/'))
    return { isHeld: true, isStopRequested: false };
  return { data: thread };
}

test('an agent quotes a post with imported logins, after one approval', async ({
  baseURL,
}) => {
  if (!baseURL) throw new Error('The isolated shell URL is required.');
  const data = fs.mkdtempSync(
    path.join(os.tmpdir(), 'genfeed-runtime-electron-'),
  );
  const home = makeHome(data);
  const api = http.createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(
      JSON.stringify(
        answerFixtureApi(new URL(request.url || '/', baseURL).pathname),
      ),
    );
  });
  await new Promise<void>((resolve) => api.listen(57163, '127.0.0.1', resolve));
  const apiURL = 'http://127.0.0.1:57163';
  const requireDesktop = createRequire(path.join(desktopRoot, 'package.json'));
  const electron = await _electron.launch({
    args: [path.join(desktopRoot, 'scripts/runtime-acceptance-launcher.cjs')],
    cwd: desktopRoot,
    env: {
      ELECTRON_RUN_AS_NODE: '',
      GENFEED_DESKTOP_APP_PORT: new URL(baseURL).port,
      GENFEED_DESKTOP_APP_URL: baseURL,
      GENFEED_DESKTOP_CDN_URL: apiURL,
      GENFEED_DESKTOP_SENTRY_DSN: '',
      GENFEED_RUNTIME_ACCEPTANCE_API: apiURL,
      GENFEED_RUNTIME_ACCEPTANCE_DATA: data,
      HOME: home,
      PATH: `${home}/bin:${process.env.PATH || ''}`,
    },
    executablePath: requireDesktop('electron') as string,
  });
  try {
    await electron.evaluate(({ session }, html) => {
      const { fromPartition } = session;
      session.fromPartition = (partition, options) => {
        const target = fromPartition.call(session, partition, options);
        if (
          partition.startsWith('persist:genfeed-browser-') &&
          !target.protocol.isProtocolHandled('https')
        )
          target.protocol.handle(
            'https',
            () =>
              new Response(html, { headers: { 'content-type': 'text/html' } }),
          );
        return target;
      };
    }, SITE);
    const context = electron.context();
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === 'x.com') return route.continue();
      if (url.pathname.startsWith('/v1/'))
        return route.fulfill({ json: buildUnhandledApiMockBody(url.href) });
      if (url.origin !== baseURL) return route.abort();
      return route.continue();
    });
    await context.addCookies([
      { name: '__playwright_test', url: baseURL, value: 'true' },
      {
        name: '__playwright_workspace',
        url: baseURL,
        value: '/test-org/brand-1',
      },
    ]);
    await electron.evaluate(() =>
      (
        globalThis as unknown as {
          __genfeedRuntimeAcceptance: { control: (action: string) => void };
        }
      ).__genfeedRuntimeAcceptance.control('start'),
    );
    const page = await electron.firstWindow();
    await expect.poll(() => page.url()).toContain(baseURL);
    // The agent page calls the API by its full address. The launcher would
    // cancel that before the mocks above could answer it.
    await electron.evaluate(({ session }, host) => {
      session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
        const url = new URL(details.url);
        callback({
          cancel:
            !['data:', 'devtools:'].includes(url.protocol) &&
            ![host, 'api.genfeed.ai'].includes(url.host),
        });
      });
    }, new URL(baseURL).host);
    await mockAgentSocketHandshake(page);
    await createAuthenticatedPage(
      page,
      context,
      {},
      new URL('/workspace', baseURL).href,
    );
    await mockThread(page);
    await page.goto(new URL(`/test-org/~/agent/${THREAD_ID}`, baseURL).href);

    await page.getByTestId('agent-browser-button').click();
    const panel = page.getByTestId('agent-browser-panel');
    await expect(panel).toContainText('Not signed in to any social site');
    await panel.getByRole('button', { name: 'Import logins' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import logins' });
    await dialog.getByRole('button', { name: 'Import from Firefox' }).click();
    await expect(dialog).toContainText('Signed in: X');
    await page.keyboard.press('Escape');
    await expect(panel).toContainText('Signed in: X');

    const composer = page.locator('[contenteditable="true"], textarea').last();
    await composer.click();
    await page.keyboard.type('Quote the post from Ada on X and say thank you.');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Allow this in the browser?')).toBeVisible();
    await expect(page.getByText('More of it ships on Friday.')).toBeVisible();
    const posted = () =>
      electron.evaluate(async ({ webContents }) => {
        const site = webContents
          .getAllWebContents()
          .find((candidate) => candidate.getURL().startsWith('https://x.com'));
        return site?.executeJavaScript(
          "document.querySelector('[data-testid=posted]')?.innerText ?? null",
        );
      });
    expect(await posted()).toBeNull();

    await page.getByRole('button', { name: 'Allow once' }).click();
    await expect(
      page.getByTestId('agent-conversation-column').getByText('Posted.'),
    ).toBeVisible();
    expect(await posted()).toBe(DRAFT);
  } finally {
    await electron.close();
    await new Promise((resolve) => api.close(resolve));
    fs.rmSync(data, { force: true, recursive: true });
  }
});
