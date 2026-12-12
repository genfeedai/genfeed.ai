import { CredentialPlatform } from '@genfeedai/contracts';
import { GoogleColorIcon } from '@genfeedai/helpers/ui/icons/brands';
import { Star } from 'lucide-react';
import { describe, expect, it } from 'vitest';

import {
  groupOAuthConnectPlatforms,
  isApiKeyConnectPlatform,
  OAUTH_CONNECT_PLATFORMS,
  resolveOAuthConnectPlatformCatalog,
  resolveOAuthServicePath,
} from './oauth-connect-platforms';

describe('resolveOAuthServicePath', () => {
  it('prefers an explicit servicePath', () => {
    expect(resolveOAuthServicePath('google_ads', 'google-ads')).toBe(
      'google-ads',
    );
  });

  it('hyphenates underscore CredentialPlatform values', () => {
    expect(resolveOAuthServicePath(CredentialPlatform.GOOGLE_ADS)).toBe(
      'google-ads',
    );
    expect(resolveOAuthServicePath('twitter')).toBe('twitter');
  });
});

describe('OAUTH_CONNECT_PLATFORMS ads tiles', () => {
  it('exposes Meta Ads via Facebook OAuth and a single Google Ads tile for YouTube', () => {
    const meta = OAUTH_CONNECT_PLATFORMS.find(
      (p) => p.connectId === 'meta-ads',
    );
    const googleAds = OAUTH_CONNECT_PLATFORMS.find(
      (p) => p.connectId === 'google-ads',
    );
    const youtubeAdsTiles = OAUTH_CONNECT_PLATFORMS.filter(
      (p) => p.connectId === 'youtube-ads',
    );

    expect(meta?.platform).toBe(CredentialPlatform.FACEBOOK);
    expect(meta?.servicePath).toBe('facebook');
    expect(googleAds?.platform).toBe(CredentialPlatform.GOOGLE_ADS);
    expect(googleAds?.servicePath).toBe('google-ads');
    expect(googleAds?.Icon).toBe(GoogleColorIcon);
    expect(youtubeAdsTiles).toEqual([]);
  });
});

describe('OAUTH_CONNECT_PLATFORMS publishing tiles', () => {
  it('lists Ghost, dev.to and Beehiiv under Publishing as key-based connects', () => {
    expect(
      groupOAuthConnectPlatforms()
        .find((group) => group.id === 'publishing')
        ?.platforms.map(({ connectMethod, label, platform, servicePath }) => ({
          connectMethod,
          label,
          platform,
          servicePath,
        })),
    ).toEqual([
      {
        connectMethod: 'api_key',
        label: 'Ghost',
        platform: CredentialPlatform.GHOST,
        servicePath: 'ghost',
      },
      {
        connectMethod: 'api_key',
        label: 'dev.to',
        platform: CredentialPlatform.DEV_TO,
        servicePath: 'devto',
      },
      {
        connectMethod: 'api_key',
        label: 'Beehiiv',
        platform: CredentialPlatform.BEEHIIV,
        servicePath: 'beehiiv',
      },
    ]);
  });

  it.each([
    [CredentialPlatform.GHOST, true],
    [CredentialPlatform.DEV_TO, true],
    [CredentialPlatform.BEEHIIV, true],
    [CredentialPlatform.TWITTER, false],
    [CredentialPlatform.YOUTUBE, false],
  ])('isApiKeyConnectPlatform(%s) is %s', (platform, expected) => {
    const tile = OAUTH_CONNECT_PLATFORMS.find((p) => p.platform === platform);

    expect(tile && isApiKeyConnectPlatform(tile)).toBe(expected);
  });
});

describe('OAUTH_CONNECT_PLATFORMS Bluesky tile', () => {
  it('connects Bluesky through OAuth like the other social networks, never a key form', () => {
    const social = groupOAuthConnectPlatforms().find(
      (group) => group.id === 'social',
    );
    const bluesky = social?.platforms.find(
      (item) => item.platform === CredentialPlatform.BLUESKY,
    );

    expect(bluesky?.label).toBe('Bluesky');
    expect(bluesky && isApiKeyConnectPlatform(bluesky)).toBe(false);
    expect(bluesky && resolveOAuthServicePath(bluesky.platform)).toBe(
      'bluesky',
    );
  });
});

describe('OAUTH_CONNECT_PLATFORMS catalog', () => {
  it.each(['unknown', 'unavailable'] as const)(
    'leaves Threads out of the catalog while readiness is %s',
    (readiness) => {
      const tiles = resolveOAuthConnectPlatformCatalog({ threads: readiness });

      expect(
        tiles.some((item) => item.platform === CredentialPlatform.THREADS),
      ).toBe(false);
    },
  );

  it('enables one canonical Threads service path when readiness is available', () => {
    const threads = resolveOAuthConnectPlatformCatalog({
      threads: 'available',
    }).filter((item) => item.platform === CredentialPlatform.THREADS);

    expect(threads).toHaveLength(1);
    expect(threads[0]).toMatchObject({
      isConnectAvailable: true,
      readiness: 'available',
    });
    expect(
      resolveOAuthServicePath(
        threads[0]?.platform ?? '',
        threads[0]?.servicePath,
      ),
    ).toBe('threads');
  });

  it('retains the existing order and behavior for platforms without readiness gates', () => {
    const withoutReadinessGates = (platforms: typeof OAUTH_CONNECT_PLATFORMS) =>
      platforms
        .filter((item) => !item.readinessKey)
        .map((item) => item.connectId ?? item.platform);

    expect(
      withoutReadinessGates(
        resolveOAuthConnectPlatformCatalog({ threads: 'unavailable' }),
      ),
    ).toEqual(withoutReadinessGates(OAUTH_CONNECT_PLATFORMS));
    expect(
      resolveOAuthConnectPlatformCatalog({ threads: 'unavailable' })
        .filter((item) => item.platform !== CredentialPlatform.THREADS)
        .every((item) => item.isConnectAvailable),
    ).toBe(true);
  });

  it.each(['unknown', 'unavailable'] as const)(
    'leaves Google Business out of the catalog while readiness is %s',
    (readiness) => {
      const tiles = resolveOAuthConnectPlatformCatalog({
        google_business: readiness,
      });

      expect(
        tiles.some(
          (item) => item.platform === CredentialPlatform.GOOGLE_BUSINESS,
        ),
      ).toBe(false);
      expect(
        groupOAuthConnectPlatforms(tiles)
          .find((group) => group.id === 'social')
          ?.platforms.map((item) => item.label),
      ).toEqual(['X', 'Instagram', 'Facebook', 'LinkedIn', 'Bluesky']);
    },
  );

  it('offers Google Business under Social networks once readiness is available', () => {
    const tiles = resolveOAuthConnectPlatformCatalog({
      google_business: 'available',
      threads: 'available',
    });
    const googleBusiness = tiles.filter(
      (item) => item.platform === CredentialPlatform.GOOGLE_BUSINESS,
    );

    expect(googleBusiness).toHaveLength(1);
    expect(googleBusiness[0]).toMatchObject({
      category: 'social',
      isConnectAvailable: true,
      label: 'Google Business',
      readiness: 'available',
    });
    expect(
      resolveOAuthServicePath(
        googleBusiness[0]?.platform ?? '',
        googleBusiness[0]?.servicePath,
      ),
    ).toBe('google-business');
    expect(
      groupOAuthConnectPlatforms(tiles)
        .find((group) => group.id === 'social')
        ?.platforms.map((item) => item.label),
    ).toEqual([
      'X',
      'Instagram',
      'Facebook',
      'LinkedIn',
      'Threads',
      'Bluesky',
      'Google Business',
    ]);
  });

  it('omits Reddit while Genfeed lacks approved Reddit Data API access', () => {
    expect(
      OAUTH_CONNECT_PLATFORMS.some(
        (p) => p.platform === CredentialPlatform.REDDIT,
      ),
    ).toBe(false);
    expect(
      groupOAuthConnectPlatforms().some((group) => group.id === 'communities'),
    ).toBe(false);
  });

  it('includes Fanvue under Creator through its existing service route', () => {
    const fanvue = OAUTH_CONNECT_PLATFORMS.find(
      (p) => p.platform === CredentialPlatform.FANVUE,
    );

    expect(fanvue).toBeDefined();
    expect(fanvue?.label).toBe('Fanvue');
    expect(fanvue?.category).toBe('creator');
    expect(fanvue?.servicePath).toBe('fanvue');
    expect(fanvue?.Icon).toBe(Star);
    expect(fanvue?.iconClassName).toBe('text-platform-fanvue');
    expect(
      groupOAuthConnectPlatforms().some((group) => group.label === 'Creator'),
    ).toBe(true);
    expect(
      resolveOAuthServicePath(fanvue?.platform ?? '', fanvue?.servicePath),
    ).toBe('fanvue');
  });

  it('omits X Ads while its OAuth 1.0a migration is incomplete', () => {
    expect(
      OAUTH_CONNECT_PLATFORMS.some(
        (p) => p.platform === CredentialPlatform.X_ADS,
      ),
    ).toBe(false);
  });

  it('includes Restream under video for multistream chat OAuth', () => {
    const restream = OAUTH_CONNECT_PLATFORMS.find(
      (p) => p.platform === CredentialPlatform.RESTREAM,
    );
    expect(restream).toBeDefined();
    expect(restream?.label).toBe('Restream');
    expect(restream?.category).toBe('video');
    expect(restream?.servicePath).toBe('restream');
    expect(
      resolveOAuthServicePath(restream?.platform ?? '', restream?.servicePath),
    ).toBe('restream');
  });

  it('carries an icon and colour for every tile', () => {
    for (const platform of OAUTH_CONNECT_PLATFORMS) {
      // React component types may be functions or wrapper objects such as
      // forwardRef; the catalog contract is that an icon is present.
      expect(platform.Icon).toBeTruthy();
      expect(platform.iconClassName).toBeTruthy();
    }
  });
});

describe('OAUTH_CONNECT_PLATFORMS messaging tiles', () => {
  it('lists Discord, Slack and Telegram in the Messaging group, each on its own service path', () => {
    const messaging = groupOAuthConnectPlatforms(OAUTH_CONNECT_PLATFORMS).find(
      (group) => group.id === 'messaging',
    );

    expect(
      messaging?.platforms.map((tile) => [
        tile.label,
        tile.platform,
        tile.servicePath,
      ]),
    ).toEqual([
      ['Discord', CredentialPlatform.DISCORD, 'discord'],
      ['Slack', CredentialPlatform.SLACK, 'slack'],
      ['Telegram', CredentialPlatform.TELEGRAM, 'telegram'],
    ]);
  });
});

it('only offers Search Console when its OAuth callback is configured', () => {
  const hasSearch = (readiness: 'available' | 'unavailable') =>
    resolveOAuthConnectPlatformCatalog({
      google_search_console: readiness,
    }).some(
      (item) =>
        item.platform === CredentialPlatform.GOOGLE_SEARCH_CONSOLE &&
        item.isConnectAvailable,
    );
  expect(hasSearch('available')).toBe(true);
  expect(hasSearch('unavailable')).toBe(false);
});
