import { describe, expect, it } from 'bun:test';
import type { BrowserElementFacts } from './browser.types';
import { canClickWithoutAsking } from './browser-action-policy.util';
import {
  isAgentPage,
  parseBrowserAddress,
} from './browser-navigation-policy.util';
import {
  isImportableCookieHost,
  listSignedInSites,
} from './browser-sites.util';

const BUTTON: BrowserElementFacts = {
  draft: '',
  fingerprint: '',
  hasPopup: false,
  href: '',
  isDownload: false,
  isEditable: false,
  isPassword: false,
  isSamePageLink: false,
  isSubmit: false,
  isToggle: false,
  name: '',
  role: '',
  tag: 'button',
  testId: '',
};
const X = 'https://x.com/home';
const link = (href: string) => ({ ...BUTTON, href, name: 'Go', tag: 'a' });

describe('canClickWithoutAsking', () => {
  it.each([
    ['a text field', { ...BUTTON, isEditable: true }],
    ['a link to read', link('https://x.com/ada/status/1')],
    ['"Show more"', { ...BUTTON, name: 'Show more' }],
    ["X's reply composer", { ...BUTTON, name: '3 Replies', testId: 'reply' }],
    [
      "X's repost menu",
      {
        ...BUTTON,
        hasPopup: true,
        name: '3 reposts. Repost',
        testId: 'retweet',
      },
    ],
    [
      '"Quote" in that menu',
      {
        ...link('https://x.com/compose/post'),
        name: 'Quote',
        role: 'menuitem',
      },
    ],
    ['a tab', { ...BUTTON, name: 'Latest', role: 'tab' }],
  ])('lets the agent use %s', (_name, facts) => {
    expect(canClickWithoutAsking(facts, X)).toBe(true);
  });

  it.each([
    ['Post', { ...BUTTON, name: 'Post' }],
    ['a button without a name', BUTTON],
    ['a button in another language', { ...BUTTON, name: 'Publier' }],
    ['a like', { ...BUTTON, isToggle: true, name: 'Like' }],
    ['a submit named "More"', { ...BUTTON, isSubmit: true, name: 'More' }],
    ['a share menu', { ...BUTTON, hasPopup: true, name: 'Share post' }],
    [
      '"Repost" in the menu',
      {
        ...BUTTON,
        name: 'Repost',
        role: 'menuitem',
        tag: 'div',
        testId: 'retweetConfirm',
      },
    ],
    [
      'a repost button without a menu',
      { ...BUTTON, name: 'Repost', testId: 'retweet' },
    ],
    ['a logout link', link('https://x.com/logout')],
    ['a link that acts on click', { ...link(X), isSamePageLink: true }],
    ['a script link', link('javascript:post()')],
    ['a link to Gmail', link('https://mail.google.com/')],
    ['a download', { ...link('https://x.com/a.zip'), isDownload: true }],
  ])('asks before %s', (_name, facts) => {
    expect(canClickWithoutAsking(facts, X)).toBe(false);
  });

  it("trusts X's own markers on X only", () => {
    const facts = { ...BUTTON, name: 'Send', testId: 'reply' };
    expect(canClickWithoutAsking(facts, 'https://x.com.evil.test/')).toBe(
      false,
    );
  });
});

describe('browser addresses', () => {
  it('adds https to a bare host', () => {
    expect(parseBrowserAddress(' x.com/home ')?.href).toBe(X);
  });

  it.each([
    'http://127.0.0.1:3000/',
    'http://2130706433/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://169.254.169.254/latest/meta-data',
    'http://192.168.1.1/',
    'http://localhost./',
    'http://printer.local/',
    'http://intranet/',
    Object.assign(new URL('https://x.com/'), {
      password: 'fixture',
      username: 'user',
    }).href,
    'file:///etc/passwd',
    'javascript:alert(1)',
    'chrome://settings',
    '',
  ])('refuses %s', (address) => {
    expect(parseBrowserAddress(address)).toBeNull();
  });

  it('keeps the agent out of the Google account YouTube signs in with', () => {
    expect(isAgentPage('https://www.youtube.com/')).toBe(true);
    expect(isAgentPage('https://mail.google.com/')).toBe(false);
    expect(isAgentPage('https://myaccount.google.com/')).toBe(false);
    expect(isAgentPage('https://notgoogle.com/')).toBe(true);
  });
});

describe('browser sites', () => {
  it('imports social hosts and only the Google hosts that sign in', () => {
    for (const host of ['.x.com', 'www.linkedin.com', 'accounts.google.com'])
      expect(isImportableCookieHost(host)).toBe(true);
    for (const host of [
      'mail.google.com',
      'mybank.com',
      'notx.com',
      'x.com.evil.test',
    ])
      expect(isImportableCookieHost(host)).toBe(false);
  });

  it('counts a site as signed in only with its login cookie', () => {
    expect(
      listSignedInSites([
        { domain: '.x.com', name: 'guest_id', value: '1' },
        { domain: '.linkedin.com', name: 'li_at', value: 'token' },
        { domain: '.instagram.com', name: 'sessionid', value: '' },
      ]),
    ).toEqual(['linkedin']);
  });
});
