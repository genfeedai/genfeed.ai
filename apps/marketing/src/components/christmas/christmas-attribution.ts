import { getAppSignUpUrl } from '@data/app-links';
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

/** The app sign-up page, the fallback for "Open in Genfeed" while claim is not live. */
export function genfeedSignUpUrl(
  surface: ChristmasSurface,
  ref?: string,
): string {
  const url = new URL(getAppSignUpUrl());
  for (const [key, value] of eventUtm(surface, ref)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}
