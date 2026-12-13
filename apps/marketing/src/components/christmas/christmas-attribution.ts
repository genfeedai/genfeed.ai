import type { EventAttribution } from './christmas-api';

/** Which part of the Christmas pages a link to Genfeed sits on. */
export type ChristmasSurface = 'flow' | 'landing' | 'photos' | 'thanks';

const SOURCE = 'event-christmas';

function clean(value: string | null): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, 200) : undefined;
}

/** The ad tags on the page the visitor landed on, sent with the order. */
export function readEventAttribution(
  location: Pick<Location, 'href' | 'search'>,
): EventAttribution {
  const params = new URLSearchParams(location.search);
  const attribution: EventAttribution = {
    fbclid: clean(params.get('fbclid')),
    gclid: clean(params.get('gclid')),
    landingUrl: location.href.split('#')[0]?.slice(0, 500),
    ref: clean(params.get('ref')),
    utmCampaign: clean(params.get('utm_campaign')),
    utmContent: clean(params.get('utm_content')),
    utmMedium: clean(params.get('utm_medium')),
    utmSource: clean(params.get('utm_source')),
    utmTerm: clean(params.get('utm_term')),
  };
  return Object.fromEntries(
    Object.entries(attribution).filter(([, value]) => value !== undefined),
  ) as EventAttribution;
}

const AD_TAGS = [
  'fbclid',
  'gclid',
  'ref',
  'utm_campaign',
  'utm_content',
  'utm_medium',
  'utm_source',
  'utm_term',
] as const;

/**
 * The ad tags of the page the visitor landed on, to carry to the film
 * questionnaire's own page, where the order reads them.
 */
export function carryEventAttribution(search: string): URLSearchParams {
  const params = new URLSearchParams(search);
  const carried = new URLSearchParams();
  for (const tag of AD_TAGS) {
    const value = params.get(tag);
    if (value) carried.set(tag, value);
  }
  return carried;
}

/** UTM tags for every link from these pages to Genfeed. `ref` is only passed on when the visitor came with one. */
export function eventUtm(
  surface: ChristmasSurface,
  ref?: string,
): URLSearchParams {
  const params = new URLSearchParams({
    utm_campaign: 'christmas',
    utm_medium: surface,
    utm_source: SOURCE,
  });
  if (ref) {
    params.set('ref', ref);
  }
  return params;
}

/** genfeed.ai itself, for "Discover Genfeed". */
export function discoverGenfeedUrl(
  surface: ChristmasSurface,
  ref?: string,
): string {
  return `https://genfeed.ai/?${eventUtm(surface, ref).toString()}`;
}
