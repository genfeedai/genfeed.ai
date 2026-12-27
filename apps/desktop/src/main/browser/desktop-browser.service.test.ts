import { beforeEach, describe, expect, it } from 'bun:test';
import { EventEmitter } from 'node:events';
import type { BrowserMcpAction } from '@genfeedai/local-server';
import type { BrowserWindow } from 'electron';
import { electronMockState } from '../test-support/electron.mock';
import type {
  BrowserApprovalRequest,
  BrowserElementFacts,
} from './browser.types';
import type { DesktopBrowserLoginImportService } from './browser-login-import.service';
import type { PageCommand } from './browser-page-script.util';
import type { DesktopBrowserService as BrowserService } from './desktop-browser.service';

// The mock has to be in place before the service loads Electron.
const { DesktopBrowserService } = await import('./desktop-browser.service');

const POST: BrowserElementFacts = {
  draft: 'We ship on Friday.',
  fingerprint: 'post-1',
  hasPopup: false,
  href: '',
  isDownload: false,
  isEditable: false,
  isPassword: false,
  isSamePageLink: false,
  isSubmit: false,
  isToggle: false,
  name: 'Post',
  role: '',
  tag: 'button',
  testId: '',
};
const TURN = { threadId: 'thread-1', turnId: 'turn-1' };
const COMMAND_PATTERN = /\)\((\{.*\})\)$/s;

/** A page that answers the scripts Genfeed runs in it. */
class FakePage extends EventEmitter {
  /** What reached the page: clicks, keys and typed text. */
  readonly done: string[] = [];
  addresses = ['93.184.216.34'];
  facts: BrowserElementFacts = POST;
  url = '';
  navigationHistory = { canGoBack: () => false, canGoForward: () => false };
  session = {
    resolveHost: async () => ({
      endpoints: this.addresses.map((address) => ({ address })),
    }),
  };
  close = () => undefined;
  getTitle = () => 'Page';
  getURL = () => this.url;
  isDestroyed = () => false;
  isLoading = () => false;
  isLoadingMainFrame = () => false;
  setWindowOpenHandler = () => undefined;
  insertText = async (text: string) => {
    this.done.push(`type:${text}`);
  };
  loadURL = async (url: string) => {
    this.url = url;
  };
  executeJavaScriptInIsolatedWorld = async (
    _world: number,
    [{ code }]: [{ code: string }],
  ) => {
    const command: PageCommand = JSON.parse(
      COMMAND_PATTERN.exec(code)?.[1] ?? '{}',
    );
    if (command.type === 'read') return { content: { elements: [], text: '' } };
    if (command.type === 'click' || command.type === 'press') {
      const isSame = command.fingerprint === this.facts.fingerprint;
      if (isSame) this.done.push(command.type);
      return { isDone: isSame };
    }
    return { facts: this.facts, isDone: this.facts.isEditable };
  };
}

describe('DesktopBrowserService for an agent', () => {
  let page: FakePage;
  let account: string | null;
  let partitions: string[];
  let asked: BrowserApprovalRequest[];
  let answer: () => Promise<boolean>;
  let browser: BrowserService;
  let connection: AbortController;
  const run = (action: BrowserMcpAction, caller = TURN) =>
    browser.run(caller, action, connection.signal);

  beforeEach(async () => {
    page = new FakePage();
    connection = new AbortController();
    account = 'server:member-1';
    partitions = [];
    asked = [];
    answer = async () => true;
    electronMockState.browser.createView = () => ({
      getVisible: () => false,
      setBounds: () => undefined,
      setVisible: () => undefined,
      webContents: page,
    });
    electronMockState.browser.openSession = (partition) => {
      partitions.push(partition);
      return Object.assign(new EventEmitter(), {
        cookies: { get: async () => [] },
        getUserAgent: () =>
          'Mozilla/5.0 Chrome/156.0 Electron/45 Safari/537.36',
        setPermissionCheckHandler: () => undefined,
        setPermissionRequestHandler: () => undefined,
        setUserAgent: () => undefined,
        webRequest: { onBeforeRequest: () => undefined },
      });
    };
    browser = new DesktopBrowserService({
      getAccountKey: () => account,
      getWindow: () =>
        ({
          contentView: {
            addChildView: () => undefined,
            removeChildView: () => undefined,
          },
          isDestroyed: () => false,
        }) as unknown as BrowserWindow,
      importer: {} as DesktopBrowserLoginImportService,
      onStateChanged: () => undefined,
      requestApproval: async (request) => {
        asked.push(request);
        return answer();
      },
    });
    await run({ type: 'open', url: 'x.com/home' });
  });

  it('posts only after the user has seen the draft and allowed it', async () => {
    answer = async () => {
      expect(page.done).toEqual([]);
      return true;
    };
    await run({ ref: 1, type: 'click' });

    expect(asked).toEqual([
      {
        ...TURN,
        detail: 'We ship on Friday.',
        signal: connection.signal,
        title: 'Click "Post" on x.com',
      },
    ]);
    expect(page.done).toEqual(['click']);
  });

  it.each([
    { ref: 1, type: 'click' },
    { key: 'Enter', type: 'press' },
  ] as const)('does nothing when the user declines: %j', async (action) => {
    answer = async () => false;
    await expect(run(action)).rejects.toThrow('did not approve');
    expect(page.done).toEqual([]);
  });

  it.each([
    { ref: 1, type: 'click' },
    { key: 'Enter', type: 'press' },
  ] as const)(
    'does not act on a draft that changed after the user allowed it: %j',
    async (action) => {
      answer = async () => {
        page.facts = { ...POST, fingerprint: 'post-2' };
        return true;
      };
      await expect(run(action)).rejects.toThrow('The page changed');
      expect(page.done).toEqual([]);
    },
  );

  it('does not act for a turn that ended while the user was deciding', async () => {
    answer = async () => {
      browser.releaseTurn(TURN.turnId);
      return true;
    };
    await expect(run({ ref: 1, type: 'click' })).rejects.toThrow('has ended');
    expect(page.done).toEqual([]);
  });

  it('does not act for an agent that stopped waiting for the answer', async () => {
    answer = async () => {
      connection.abort();
      return true;
    };
    await expect(run({ ref: 1, type: 'click' })).rejects.toThrow(
      'Nothing was done',
    );
    expect(page.done).toEqual([]);
  });

  it('types a draft without asking, but never a password', async () => {
    const typing = { ref: 1, shouldClear: false, text: 'hi', type: 'type' };
    page.facts = { ...POST, isEditable: true };
    await run(typing as BrowserMcpAction);
    page.facts = { ...POST, isPassword: true };
    await expect(run(typing as BrowserMcpAction)).rejects.toThrow('Passwords');

    expect(asked).toEqual([]);
    expect(page.done).toEqual(['type:hi']);
  });

  it('does not read a Google page the user opened', async () => {
    page.url = 'https://mail.google.com/';
    await expect(run({ type: 'read' })).rejects.toThrow('private to the user');
  });

  it('refuses a public name that points at this network', async () => {
    page.addresses = ['127.0.0.1'];
    await expect(
      run({ type: 'open', url: 'https://rebind.test/' }),
    ).rejects.toThrow('private network');
    expect(page.url).toBe('https://x.com/home');
  });

  it('serves one conversation at a time', async () => {
    const other = { threadId: 'thread-2', turnId: 'turn-2' };
    await expect(run({ type: 'read' }, other)).rejects.toThrow(
      'Another conversation',
    );
    expect((await browser.getState()).agentThreadId).toBe('thread-1');
    browser.releaseTurn(TURN.turnId);
    await run({ type: 'read' }, other);
    expect((await browser.getState()).agentThreadId).toBe('thread-2');
  });

  it('keeps the logins of each account apart, and has none when signed out', async () => {
    browser.close();
    account = 'server:member-2';
    await run({ type: 'open', url: 'x.com' });
    expect(new Set(partitions).size).toBe(2);
    expect(partitions.join()).not.toContain('member');

    browser.close();
    account = null;
    await expect(run({ type: 'open', url: 'x.com' })).rejects.toThrow(
      'Sign in to Genfeed',
    );
  });
});
