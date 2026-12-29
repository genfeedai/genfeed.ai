/**
 * Creators live at `genfeed.ai/@<handle>`. App Router reads a folder named
 * `@x` as a parallel-route slot, so the pages sit in `app/creator-profile`
 * and these rewrites serve them under the handle. The handle segment follows
 * `BRAND_HANDLE_PATTERN`; anything else falls through to the 404 page.
 */
const HANDLE_SEGMENT = ':handle([a-z0-9]+(?:-[a-z0-9]+)*)';

export const CREATOR_PROFILE_ROUTE_PREFIX = '/creator-profile';

const ARTICLE_SLUG_SEGMENT = ':slug([a-z0-9]+(?:-[a-z0-9]+)*)';

/**
 * The Markdown copy of an article (`markdown/route.ts`), reached at
 * `/@handle/articles/slug.md` or at the article URL by a client that sends
 * `Accept: text/markdown`. These must run before the catch-all below.
 */
export const CREATOR_ARTICLE_MARKDOWN_REWRITES = [
  {
    destination: `${CREATOR_PROFILE_ROUTE_PREFIX}/:handle/articles/:slug/markdown`,
    source: `/@${HANDLE_SEGMENT}/articles/${ARTICLE_SLUG_SEGMENT}.md`,
  },
  {
    destination: `${CREATOR_PROFILE_ROUTE_PREFIX}/:handle/articles/:slug/markdown`,
    has: [
      {
        key: 'accept',
        type: 'header' as const,
        value: '.*text/markdown.*',
      },
    ],
    source: `/@${HANDLE_SEGMENT}/articles/${ARTICLE_SLUG_SEGMENT}`,
  },
];

// Follows `CONTENT_PREVIEW_TOKEN_SEGMENT`. `next.config.ts` loads this file and
// cannot resolve workspace TypeScript, so the pattern is repeated here.
const INVITE_TOKEN_SEGMENT = ':token([A-Za-z0-9_-]{43})';

/**
 * The Markdown copy of a private page (`invite/[token]/markdown/route.ts`),
 * reached like an article's. These must run before the catch-all below.
 */
export const CREATOR_INVITE_MARKDOWN_REWRITES = [
  {
    destination: `${CREATOR_PROFILE_ROUTE_PREFIX}/:handle/invite/:token/markdown`,
    source: `/@${HANDLE_SEGMENT}/invite/${INVITE_TOKEN_SEGMENT}.md`,
  },
  {
    destination: `${CREATOR_PROFILE_ROUTE_PREFIX}/:handle/invite/:token/markdown`,
    has: [
      {
        key: 'accept',
        type: 'header' as const,
        value: '.*text/markdown.*',
      },
    ],
    source: `/@${HANDLE_SEGMENT}/invite/${INVITE_TOKEN_SEGMENT}`,
  },
];

/**
 * The headers of a private link, on both of its addresses. They follow the
 * site-wide ones, which say `index`, so they must be listed after those.
 */
export const CREATOR_INVITE_HEADERS = [
  '/@:handle/invite/:path*',
  `${CREATOR_PROFILE_ROUTE_PREFIX}/:handle/invite/:path*`,
].map((source) => ({
  headers: [
    { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
    { key: 'Referrer-Policy', value: 'no-referrer' },
    { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
    {
      key: 'Content-Signal',
      value: 'ai-train=no, search=no, ai-input=yes',
    },
  ],
  source,
}));

/**
 * The wall's query keys, for the images and videos views. A profile with none
 * of them is the same page for everyone and sits in the route cache; one with
 * any of them is rendered from its query on each request, at `wall/`. The URL
 * stays `/@handle?type=...`.
 */
const CREATOR_WALL_QUERY_KEYS = ['page', 'type'];

export const CREATOR_PROFILE_REWRITES = [
  ...CREATOR_WALL_QUERY_KEYS.map((key) => ({
    destination: `${CREATOR_PROFILE_ROUTE_PREFIX}/:handle/wall`,
    has: [{ key, type: 'query' as const }],
    source: `/@${HANDLE_SEGMENT}`,
  })),
  {
    destination: `${CREATOR_PROFILE_ROUTE_PREFIX}/:handle`,
    source: `/@${HANDLE_SEGMENT}`,
  },
  {
    destination: `${CREATOR_PROFILE_ROUTE_PREFIX}/:handle/:path*`,
    source: `/@${HANDLE_SEGMENT}/:path*`,
  },
];
