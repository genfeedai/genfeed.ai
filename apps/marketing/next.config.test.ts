import { CONTENT_PREVIEW_TOKEN_SEGMENT } from '@genfeedai/contracts/constants/content-preview.constant';
import { describe, expect, it } from 'vitest';
import config from './next.config';
import { readGiftContent } from './src/data/gift-content';
import { giftRoutes } from './src/data/gift-routes';

describe('website next.config', () => {
  it('prevents private Christmas links from travelling in the Referer header', async () => {
    const rules = await config.headers?.();
    const orders = rules?.find((rule) =>
      rule.source.includes('christmas/:page(photos|thanks|film)'),
    );
    expect(orders?.headers).toContainEqual({
      key: 'Referrer-Policy',
      value: 'no-referrer',
    });
  });

  it.each([
    '/@:handle/invite/:path*',
    '/creator-profile/:handle/invite/:path*',
  ])(
    'keeps the private link %s out of indexes, referrers and caches',
    async (source) => {
      const rules = (await config.headers?.()) ?? [];
      const position = rules.findIndex((rule) => rule.source === source);

      // The site-wide rule says `index`; a later rule wins.
      expect(position).toBeGreaterThan(
        rules.findIndex((rule) => rule.source === '/(.*)'),
      );
      expect(rules[position]?.headers).toEqual(
        expect.arrayContaining([
          { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
        ]),
      );
    },
  );

  it('matches private links by the shape a minted token has', async () => {
    const rewrites = await config.rewrites?.();
    const beforeFiles = Array.isArray(rewrites)
      ? rewrites
      : (rewrites?.beforeFiles ?? []);

    expect(
      beforeFiles.filter((rule) =>
        rule.source.includes(`:token(${CONTENT_PREVIEW_TOKEN_SEGMENT})`),
      ),
    ).toHaveLength(2);
  });

  it('serves pre-optimized CDN images without Vercel transformations', () => {
    expect(config.images?.unoptimized).toBe(true);
  });

  it('aliases @genfeedai/contracts to the package index, not the enums file', () => {
    expect(config.turbopack?.resolveAlias).toMatchObject({
      '@genfeedai/contracts': '../../packages/contracts/src/index.ts',
      '@genfeedai/contracts/constants':
        '../../packages/contracts/src/constants/index.ts',
      '@genfeedai/contracts/interfaces':
        '../../packages/contracts/src/interfaces/index.ts',
    });
    expect(
      config.turbopack?.resolveAlias?.['@genfeedai/contracts'],
    ).not.toContain('enums/index.ts');
  });

  it('reserves training rights while allowing search and agent input', async () => {
    const headers = await config.headers?.();
    const rootHeaders = headers?.find((entry) => entry.source === '/(.*)');

    expect(rootHeaders?.headers).toContainEqual({
      key: 'Content-Signal',
      value: 'ai-train=no, search=yes, ai-input=yes',
    });
  });

  it('negotiates markdown for the homepage when an agent requests it', async () => {
    const rewrites = await config.rewrites?.();

    expect(rewrites).toEqual({
      afterFiles: [],
      beforeFiles: [
        {
          destination: '/.well-known/agent-content/home',
          has: [
            {
              key: 'accept',
              type: 'header',
              value: '.*text/markdown.*',
            },
          ],
          source: '/',
        },
        {
          destination: '/creator-profile/:handle/articles/:slug/markdown',
          source:
            '/@:handle([a-z0-9]+(?:-[a-z0-9]+)*)/articles/:slug([a-z0-9]+(?:-[a-z0-9]+)*).md',
        },
        {
          destination: '/creator-profile/:handle/articles/:slug/markdown',
          has: [
            {
              key: 'accept',
              type: 'header',
              value: '.*text/markdown.*',
            },
          ],
          source:
            '/@:handle([a-z0-9]+(?:-[a-z0-9]+)*)/articles/:slug([a-z0-9]+(?:-[a-z0-9]+)*)',
        },
        {
          destination: '/creator-profile/:handle/invite/:token/markdown',
          source:
            '/@:handle([a-z0-9]+(?:-[a-z0-9]+)*)/invite/:token([A-Za-z0-9_-]{43}).md',
        },
        {
          destination: '/creator-profile/:handle/invite/:token/markdown',
          has: [
            {
              key: 'accept',
              type: 'header',
              value: '.*text/markdown.*',
            },
          ],
          source:
            '/@:handle([a-z0-9]+(?:-[a-z0-9]+)*)/invite/:token([A-Za-z0-9_-]{43})',
        },
        {
          destination: '/creator-profile/:handle/wall',
          has: [{ key: 'page', type: 'query' }],
          source: '/@:handle([a-z0-9]+(?:-[a-z0-9]+)*)',
        },
        {
          destination: '/creator-profile/:handle/wall',
          has: [{ key: 'type', type: 'query' }],
          source: '/@:handle([a-z0-9]+(?:-[a-z0-9]+)*)',
        },
        {
          destination: '/creator-profile/:handle',
          source: '/@:handle([a-z0-9]+(?:-[a-z0-9]+)*)',
        },
        {
          destination: '/creator-profile/:handle/:path*',
          source: '/@:handle([a-z0-9]+(?:-[a-z0-9]+)*)/:path*',
        },
        ...giftRoutes(readGiftContent(import.meta.dirname)).rewrites,
        {
          destination: '/locales/:locale',
          source: '/:locale(fr|de|es)',
        },
        {
          destination: '/locales/:locale/:path*',
          source: '/:locale(fr|de|es)/:path*',
        },
      ],
      fallback: [],
    });
  });

  it('varies the negotiated homepage response by Accept', async () => {
    const headers = await config.headers?.();
    const negotiatedHeaders = headers?.find(
      (entry) =>
        entry.source === '/' &&
        entry.has?.some(
          (condition) => 'key' in condition && condition.key === 'accept',
        ),
    );

    expect(negotiatedHeaders?.headers).toContainEqual({
      key: 'Vary',
      value: expect.stringContaining('Accept'),
    });
  });

  it('publishes the canonical OpenAPI document from the website origin', async () => {
    const redirects = await config.redirects?.();

    expect(redirects).toContainEqual({
      destination: 'https://api.genfeed.ai/v1/openapi.json',
      permanent: false,
      source: '/openapi.json',
    });
  });

  it('sends the old launch page address to /launch', async () => {
    const redirects = await config.redirects?.();

    expect(redirects).toContainEqual({
      destination: '/launch',
      permanent: true,
      source: '/launch-content',
    });
  });

  it('sends the old tool addresses to the renamed pages', async () => {
    const redirects = await config.redirects?.();

    expect(redirects).toEqual(
      expect.arrayContaining([
        {
          destination: '/tools/video-clipper',
          permanent: true,
          source: '/tools/youtube-clipper',
        },
        {
          destination: '/tools/video-to-article',
          permanent: true,
          source: '/tools/youtube-long-form',
        },
        {
          destination: '/og/video-clipper',
          permanent: true,
          source: '/og/youtube-clipper',
        },
        {
          destination: '/og/video-to-article',
          permanent: true,
          source: '/og/youtube-long-form',
        },
      ]),
    );
  });

  it('sends the internal language folder to the public address', async () => {
    const redirects = await config.redirects?.();

    expect(redirects).toContainEqual({
      destination: '/:locale/:path*',
      permanent: true,
      source: '/locales/:locale(fr|de|es)/:path*',
    });
  });

  it('sends agent pages for channels Genfeed cannot schedule to back to the agent', async () => {
    const redirects = await config.redirects?.();
    const retired = redirects?.find((rule) =>
      rule.source.endsWith(':channel(mastodon|pinterest|reddit|snapchat)'),
    );

    expect(retired).toMatchObject({ destination: '/:client', permanent: true });
    expect(retired?.source).toMatch(/^\/:client\(.*claude-code.*\)\//);
  });

  it('sends the removed YouTube agent pages to the MCP and agent pages', async () => {
    const redirects = await config.redirects?.();

    expect(redirects).toContainEqual({
      destination: '/mcp',
      permanent: true,
      source: '/mcp/youtube',
    });
    const agentRule = redirects?.find((rule) =>
      /^\/:client\(.*claude-code.*\)\/youtube$/.test(rule.source),
    );
    expect(agentRule).toMatchObject({
      destination: '/:client',
      permanent: true,
    });
  });

  it('retires the pre-handle article addresses without a redirect', async () => {
    const redirects = await config.redirects?.();

    expect(redirects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: '/articles/:slug/:path*' }),
      ]),
    );
  });

  it('delegates authorization-server discovery without redirecting origin-bound resource metadata', async () => {
    const redirects = await config.redirects?.();

    expect(redirects).toContainEqual({
      destination:
        'https://api.genfeed.ai/.well-known/oauth-authorization-server',
      permanent: false,
      source: '/.well-known/oauth-authorization-server',
    });
    expect(redirects).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: '/.well-known/oauth-protected-resource',
        }),
      ]),
    );
  });

  it('lets X frame the player card and no other website response', async () => {
    const headers = await config.headers?.();
    const playerHeaders = headers?.find((entry) => entry.source === '/x/card');

    expect(playerHeaders?.headers).toContainEqual({
      key: 'Content-Security-Policy',
      value:
        'frame-ancestors https://x.com https://*.x.com https://twitter.com https://*.twitter.com',
    });
    expect(
      playerHeaders?.headers.some(
        (header) => header.key.toLowerCase() === 'x-frame-options',
      ),
    ).toBe(false);

    const otherHeaders = headers?.filter((entry) => entry.source !== '/x/card');
    expect(otherHeaders?.length).toBeGreaterThan(0);
    for (const entry of otherHeaders ?? []) {
      expect(
        entry.headers.some(
          (header) => header.key === 'Content-Security-Policy',
        ),
      ).toBe(false);
      expect(
        entry.headers.some(
          (header) => header.key.toLowerCase() === 'x-frame-options',
        ),
      ).toBe(false);
    }
  });

  it('advertises the LLM index from robots-adjacent discovery', async () => {
    const headers = await config.headers?.();
    const rootHeaders = headers?.find((entry) => entry.source === '/(.*)');
    const link = rootHeaders?.headers.find((header) => header.key === 'Link');
    const redirects = await config.redirects?.();

    expect(link?.value).toContain(
      '<https://genfeed.ai/llms.txt>; rel="llm-context"; type="text/plain"',
    );
    expect(redirects).toContainEqual({
      destination: '/llms.txt',
      permanent: false,
      source: '/.well-known/llm-context',
    });
  });
});
