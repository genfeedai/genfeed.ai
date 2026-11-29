import { resolveBrowserRedirect } from '@mcp/mcp/browser-redirect';

const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,*/*;q=0.8';
const SITE = 'https://genfeed.ai';

describe('resolveBrowserRedirect', () => {
  it.each([
    ['/mcp', 'https://genfeed.ai/mcp'],
    ['/mcp/', 'https://genfeed.ai/mcp'],
    ['/mcp/claude', 'https://genfeed.ai/claude'],
  ])('sends a browser opening %s to %s', (path, expected) => {
    expect(
      resolveBrowserRedirect(
        { headers: { accept: BROWSER_ACCEPT }, path },
        SITE,
      ),
    ).toBe(expected);
  });

  it('keeps an MCP client on the endpoint', () => {
    const cases = [
      { accept: 'text/event-stream' },
      { accept: 'application/json, text/event-stream' },
      { accept: '*/*' },
      {},
      { accept: BROWSER_ACCEPT, authorization: 'Bearer token' },
      { accept: BROWSER_ACCEPT, 'mcp-session-id': 'session-1' },
    ];
    expect(
      cases.map((headers) =>
        resolveBrowserRedirect({ headers, path: '/mcp' }, SITE),
      ),
    ).toEqual(cases.map(() => null));
  });

  it('never redirects the admin endpoint or other paths', () => {
    expect(
      ['/mcp/admin', '/mcp/linkedin', '/', '/v1/docs'].map((path) =>
        resolveBrowserRedirect(
          { headers: { accept: BROWSER_ACCEPT }, path },
          SITE,
        ),
      ),
    ).toEqual([null, null, null, null]);
  });

  it('tolerates a trailing slash on the website URL', () => {
    expect(
      resolveBrowserRedirect(
        { headers: { accept: BROWSER_ACCEPT }, path: '/mcp' },
        'https://genfeed.ai/',
      ),
    ).toBe('https://genfeed.ai/mcp');
  });
});
