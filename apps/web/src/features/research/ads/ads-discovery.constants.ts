import {
  AdsChannel,
  type AdsDiscoveryQuery,
  AdsPlatform,
  type AdsResearchPlatform,
} from '@genfeedai/contracts/interfaces';

const EUROPE =
  'FR AT BE BG HR CY CZ DK EE FI DE GR HU IS IE IT LV LI LT LU MT NL NO PL PT RO SK SI ES SE CH GB'
    .split(' ')
    .sort();

const COUNTRIES = [
  ...new Set([
    'US',
    'CA',
    'AU',
    'NZ',
    'BR',
    'MX',
    'IN',
    'JP',
    'KR',
    'SG',
    'ZA',
    ...EUROPE,
  ]),
].sort();

export type AdsDiscoveryProvider = AdsDiscoveryQuery['platform'];
export type AdsDiscoveryFormat = NonNullable<AdsDiscoveryQuery['mediaType']>;

export const DISCOVERY_FORMATS: readonly AdsDiscoveryFormat[] = [
  'visual',
  'image',
  'video',
];

/** Smallest keyword the saved-ads search accepts. */
export const DISCOVERY_MIN_KEYWORD_LENGTH = 2;

/**
 * The public archive behind the page's Platform facet. "All platforms" reads
 * the Meta archive, the widest one; X publishes no keyword archive.
 */
export function getDiscoveryProvider(
  platform: AdsResearchPlatform | 'all',
  channel: AdsChannel,
): AdsDiscoveryProvider | null {
  if (platform === AdsPlatform.X) {
    return null;
  }
  if (platform === AdsPlatform.GOOGLE) {
    return channel === AdsChannel.YOUTUBE ? 'youtube' : AdsPlatform.GOOGLE;
  }
  return platform === 'all' ? AdsPlatform.META : platform;
}

/** The TikTok archive only covers Europe. */
export function getDiscoveryCountries(
  provider: AdsDiscoveryProvider | null,
): readonly string[] {
  return provider === AdsPlatform.TIKTOK ? EUROPE : COUNTRIES;
}
