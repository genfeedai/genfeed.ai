import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHRISTMAS_FILM } from '@genfeedai/contracts/constants/event-pages.constant';
import { IS_YOUTUBE_APP_ONLY } from '@genfeedai/contracts/enums/action-origin.enum';
import { createAppNextConfig } from '@genfeedai/next-config';
import { christmasDefines } from './src/data/christmas-content';
import {
  CREATOR_ARTICLE_MARKDOWN_REWRITES,
  CREATOR_INVITE_HEADERS,
  CREATOR_INVITE_MARKDOWN_REWRITES,
  CREATOR_PROFILE_REWRITES,
} from './src/data/creator-routes';
import { readGiftContent } from './src/data/gift-content';
import { giftRoutes } from './src/data/gift-routes';
import {
  X_PLAYER_CARD_PATH,
  X_PLAYER_FRAME_ANCESTORS,
} from './src/data/x-player-card';
import { AGENT_CLIENT_SLUGS } from './src/i18n/copy/agent-client-slugs';
import { LOCALIZED_MARKETING_LOCALE_PATTERN } from './src/i18n/locale-codes';
import { LOCALE_REDIRECTS, LOCALE_REWRITES } from './src/i18n/locale-routes';

const websiteDir = path.dirname(fileURLToPath(import.meta.url));

const gifts = giftRoutes(readGiftContent(websiteDir));
const config = createAppNextConfig({
  // Marketing pages are mostly static copy. Inlined CSS is written into each
  // response three times (about 745 KB per page, 83% of /about) and cannot be
  // cached between pages, so the site serves one cached stylesheet instead.
  inlineCss: false,
  headers: async () => [
    {
      headers: [
        {
          key: 'Content-Signal',
          value: 'ai-train=no, search=yes, ai-input=yes',
        },
        {
          key: 'Link',
          value: [
            '<https://genfeed.ai/sitemap.xml>; rel="sitemap"',
            '<https://genfeed.ai/llms.txt>; rel="describedby"; type="text/plain"',
            '<https://genfeed.ai/llms.txt>; rel="llm-context"; type="text/plain"',
            '<https://genfeed.ai/llms-full.txt>; rel="describedby"; type="text/plain"',
            '<https://genfeed.ai/llms-articles.txt>; rel="describedby"; type="text/plain"',
            '<https://api.genfeed.ai/v1/openapi.json>; rel="service-desc"; type="application/vnd.oai.openapi+json"',
          ].join(', '),
        },
        {
          key: 'X-Robots-Tag',
          value: 'index, follow, AI-index',
        },
      ],
      source: '/(.*)',
    },
    ...gifts.headers,
    ...CREATOR_INVITE_HEADERS,
    {
      // A buyer's private Christmas link: the page itself also says noindex,
      // but the catch-all above says `index`, so say it here too, and never
      // let a shared cache keep a copy of the photos.
      headers: [
        { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
      ],
      source: `/:locale(${LOCALIZED_MARKETING_LOCALE_PATTERN})?/christmas/:page(photos|thanks|film)/:path*`,
    },
    {
      headers: [
        {
          key: 'Content-Type',
          value: 'text/plain; charset=utf-8',
        },
      ],
      source: '/llms.txt',
    },
    {
      headers: [
        {
          key: 'Content-Type',
          value: 'text/plain; charset=utf-8',
        },
      ],
      source: '/llms-full.txt',
    },
    {
      // Next combines every matching header rule, so a catch-all
      // X-Frame-Options would still frame-block this path. Leave it unset.
      headers: [
        {
          key: 'Content-Security-Policy',
          value: X_PLAYER_FRAME_ANCESTORS,
        },
      ],
      source: X_PLAYER_CARD_PATH,
    },
    {
      has: [
        {
          key: 'accept',
          type: 'header',
          value: '.*text/markdown.*',
        },
      ],
      headers: [
        {
          key: 'Vary',
          value:
            'Accept, Accept-Encoding, RSC, Next-Router-State-Tree, Next-Router-Prefetch, Next-Router-Segment-Prefetch',
        },
      ],
      source: '/',
    },
  ],
  rewrites: async () => ({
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
      ...CREATOR_ARTICLE_MARKDOWN_REWRITES,
      ...CREATOR_INVITE_MARKDOWN_REWRITES,
      ...CREATOR_PROFILE_REWRITES,
      ...gifts.rewrites,
      ...LOCALE_REWRITES,
    ],
    fallback: [],
  }),
  redirects: async () => [
    ...gifts.redirects,
    ...LOCALE_REDIRECTS,
    // The launch page moved to the shorter address.
    { destination: '/launch', permanent: true, source: '/launch-content' },
    // Tool pages must not carry another company's name in their address.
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
    // Shared links still point at the old social images.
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
    // Agents cannot publish to these channels, so their pages were removed.
    {
      destination: '/:client',
      permanent: true,
      source: `/:client(${AGENT_CLIENT_SLUGS.join('|')})/:channel(mastodon|pinterest|reddit|snapchat)`,
    },
    // Outside agents cannot reach YouTube, so its agent pages were removed.
    ...(IS_YOUTUBE_APP_ONLY
      ? [
          { destination: '/mcp', permanent: true, source: '/mcp/youtube' },
          {
            destination: '/:client',
            permanent: true,
            source: `/:client(${AGENT_CLIENT_SLUGS.join('|')})/youtube`,
          },
        ]
      : []),
    {
      destination: 'https://api.genfeed.ai/v1/openapi.json',
      permanent: false,
      source: '/openapi.json',
    },
    {
      destination:
        'https://api.genfeed.ai/.well-known/oauth-authorization-server',
      permanent: false,
      source: '/.well-known/oauth-authorization-server',
    },
    {
      destination: '/llms.txt',
      permanent: false,
      source: '/.well-known/llm-context',
    },
  ],
  sentryProject: 'genfeed-ai',
});
const christmas = christmasDefines(websiteDir, CHRISTMAS_FILM.sampleUrl);
if (christmas) {
  config.compiler = {
    ...config.compiler,
    define: { ...config.compiler?.define, ...christmas },
  };
}

config.outputFileTracingIncludes = {
  ...config.outputFileTracingIncludes,
  '/og/gifts/**': [
    './src/components/og/fonts/*.ttf',
    '../../packages/fonts/files/Fraunces-Regular.ttf',
    '../../packages/fonts/files/DMSans-Bold.ttf',
    ...(gifts.rewrites.length ? ['./content/gifts.json'] : []),
  ],
  ...(gifts.rewrites.length && {
    '/gift-pages/**': ['./content/gifts.json'],
    '/sitemap.xml': ['./content/gifts.json'],
  }),
};
config.logging = {
  fetches: {
    fullUrl: false,
  },
};

config.turbopack = {
  ...(config.turbopack ?? {}),
  resolveAlias: {
    ...(config.turbopack?.resolveAlias ?? {}),
    '@genfeedai/contracts/constants':
      '../../packages/contracts/src/constants/index.ts',
    '@genfeedai/contracts': '../../packages/contracts/src/index.ts',
    '@genfeedai/helpers': '../../packages/helpers/src/index.ts',
    '@genfeedai/contracts/interfaces':
      '../../packages/contracts/src/interfaces/index.ts',
    '@genfeedai/serializers': '../../packages/serializers/src/index.ts',
    '@genfeedai/contracts/types': '../../packages/contracts/src/types/index.ts',
  },
  root: path.resolve(websiteDir, '../..'),
};

config.transpilePackages = [
  '@genfeedai/contracts/types',
  '@genfeedai/serializers',
  '@genfeedai/contracts/constants',
  '@genfeedai/contracts',
  '@genfeedai/helpers',
  '@genfeedai/contracts/interfaces',
];

export default config;
