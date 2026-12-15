import type { GiftManifest } from './gift-manifest';
import { GIFT_LANGUAGES } from './gift-paths';

export function giftRoutes({ occasions }: GiftManifest) {
  if (!occasions.length) return { rewrites: [], redirects: [], headers: [] };
  const slug = `:occasion(gifts|${occasions.map((item) => item.slug).join('|')})`;
  const locale = `:language(${GIFT_LANGUAGES.slice(1).join('|')})`;
  const rewrites = [
    {
      source: `/${slug}/:path*`,
      destination: '/gift-pages/en/:occasion/:path*',
    },
    {
      source: `/${locale}/${slug}/:path*`,
      destination: '/gift-pages/:language/:occasion/:path*',
    },
  ];
  const redirects = [
    {
      source: `/gift-pages/en/${slug}/:path*`,
      destination: '/:occasion/:path*',
      permanent: true,
    },
    {
      source: `/gift-pages/${locale}/${slug}/:path*`,
      destination: '/:language/:occasion/:path*',
      permanent: true,
    },
  ];
  const headers = [
    {
      source: `/${locale}?/${slug}/:step(start|photos|film|thanks)/:path*`,
      headers: [
        { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
        { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
      ],
    },
  ];
  return { rewrites, redirects, headers };
}
