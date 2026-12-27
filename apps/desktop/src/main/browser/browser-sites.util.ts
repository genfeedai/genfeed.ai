import type { DesktopBrowserSiteKey } from '@genfeedai/contracts/desktop';

interface BrowserSite {
  hosts: readonly string[];
  /** A cookie that only exists while someone is signed in. */
  loginCookie: string;
}

const BROWSER_SITES: Record<DesktopBrowserSiteKey, BrowserSite> = {
  facebook: { hosts: ['facebook.com'], loginCookie: 'c_user' },
  instagram: { hosts: ['instagram.com'], loginCookie: 'sessionid' },
  linkedin: { hosts: ['linkedin.com'], loginCookie: 'li_at' },
  pinterest: { hosts: ['pinterest.com'], loginCookie: '_pinterest_sess' },
  reddit: { hosts: ['reddit.com'], loginCookie: 'reddit_session' },
  threads: { hosts: ['threads.com', 'threads.net'], loginCookie: 'sessionid' },
  tiktok: { hosts: ['tiktok.com'], loginCookie: 'sessionid' },
  x: { hosts: ['x.com', 'twitter.com'], loginCookie: 'auth_token' },
  youtube: { hosts: ['youtube.com'], loginCookie: 'LOGIN_INFO' },
};

/**
 * YouTube signs in through Google, so these exact hosts come along. Cookies
 * of other Google hosts (Gmail, Drive, ...) are left behind.
 */
const GOOGLE_LOGIN_HOSTS = new Set([
  'accounts.google.com',
  'google.com',
  'www.google.com',
]);

const SITE_ENTRIES = Object.entries(BROWSER_SITES) as [
  DesktopBrowserSiteKey,
  BrowserSite,
][];

const OUTER_DOT_PATTERN = /^\.|\.$/g;

export function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(OUTER_DOT_PATTERN, '');
}

export function isHostWithin(host: string, parent: string): boolean {
  return host === parent || host.endsWith(`.${parent}`);
}

export function findBrowserSite(rawHost: string): DesktopBrowserSiteKey | null {
  const host = normalizeHost(rawHost);
  return (
    SITE_ENTRIES.find(([, site]) =>
      site.hosts.some((parent) => isHostWithin(host, parent)),
    )?.[0] ?? null
  );
}

/** Only cookies of the social sites are ever imported. */
export function isImportableCookieHost(rawHost: string): boolean {
  return (
    findBrowserSite(rawHost) !== null ||
    GOOGLE_LOGIN_HOSTS.has(normalizeHost(rawHost))
  );
}

export function listSignedInSites(
  cookies: readonly { domain?: string; name: string; value: string }[],
): DesktopBrowserSiteKey[] {
  const found = new Set<DesktopBrowserSiteKey>();
  for (const cookie of cookies) {
    const key = findBrowserSite(cookie.domain ?? '');
    if (key && cookie.value && BROWSER_SITES[key].loginCookie === cookie.name)
      found.add(key);
  }
  return SITE_ENTRIES.map(([key]) => key).filter((key) => found.has(key));
}
