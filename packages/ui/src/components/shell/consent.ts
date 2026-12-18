/**
 * Visitor consent for Google tags on the hosted Genfeed sites.
 *
 * The choice lives in one first-party cookie on `.genfeed.ai`, so a visitor who
 * answers on genfeed.ai is not asked again on app.genfeed.ai. It is the only
 * thing stored before consent, and it only records the answer.
 */
import { isHostedGenfeedHostname } from '@genfeedai/config/deployment';

export const CONSENT_COOKIE_NAME = 'genfeed_consent';

/** Dispatched on `window` to show the banner again, from the footer link. */
export const CONSENT_REOPEN_EVENT = 'genfeed:consent:reopen';

// Subscribers must reread the cookie. The event alone cannot grant consent.
export const CONSENT_CHANGE_EVENT = 'genfeed:consent:change';

export type ConsentChoice = 'denied' | 'granted';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;
const HOSTED_COOKIE_DOMAIN = '.genfeed.ai';
const CONSENT_COOKIE_PATTERN = new RegExp(
  `(?:^|; )${CONSENT_COOKIE_NAME}=(granted|denied)(?:;|$)`,
);

/**
 * Countries where Google tags start denied and the visitor is asked: the EU,
 * Iceland, Liechtenstein and Norway (EEA), the United Kingdom and Switzerland.
 * ISO 3166-1 alpha-2, as both Vercel's country header and Consent Mode's
 * `region` parameter take them.
 */
export const CONSENT_REGION_COUNTRIES = [
  'AT',
  'BE',
  'BG',
  'CH',
  'CY',
  'CZ',
  'DE',
  'DK',
  'EE',
  'ES',
  'FI',
  'FR',
  'GB',
  'GR',
  'HR',
  'HU',
  'IE',
  'IS',
  'IT',
  'LI',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'NO',
  'PL',
  'PT',
  'RO',
  'SE',
  'SI',
  'SK',
] as const;

/** An unknown country counts as inside the region: the safe side to err on. */
export function isConsentRequiredCountry(
  country: string | null | undefined,
): boolean {
  const code = country?.trim().toUpperCase();
  if (!code) {
    return true;
  }

  return (CONSENT_REGION_COUNTRIES as readonly string[]).includes(code);
}

/**
 * Whether the banner is needed for a request. Only the hosted sites ask, so a
 * build running on localhost (the Cloud end-to-end tier) is never covered by it.
 */
export function isConsentRequiredForRequest(request: Request): boolean {
  return (
    isHostedGenfeedHostname(new URL(request.url).hostname) &&
    isConsentRequiredCountry(request.headers.get('x-vercel-ip-country'))
  );
}

export function readConsentChoice(cookies: string): ConsentChoice | null {
  const match = CONSENT_COOKIE_PATTERN.exec(cookies);
  return match ? (match[1] as ConsentChoice) : null;
}

export function serializeConsentCookie(
  choice: ConsentChoice,
  location: Pick<Location, 'hostname' | 'protocol'>,
): string {
  const isHosted = location.hostname.endsWith(HOSTED_COOKIE_DOMAIN);
  return [
    `${CONSENT_COOKIE_NAME}=${choice}`,
    'Path=/',
    `Max-Age=${ONE_YEAR_SECONDS}`,
    'SameSite=Lax',
    ...(isHosted ? [`Domain=${HOSTED_COOKIE_DOMAIN}`] : []),
    ...(location.protocol === 'https:' ? ['Secure'] : []),
  ].join('; ');
}

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

/** GTM trigger event for tags that wait on consent, such as the Meta base tag. */
export const CONSENT_UPDATE_EVENT = 'consent_update';

/**
 * Tell the Google tags the visitor's answer. A no-op where GTM is not loaded.
 * The consent command alone fires no GTM trigger, so tags blocked on page load
 * would wait for the next page: the event lets them fire right after Accept.
 */
export function updateGoogleConsent(choice: ConsentChoice): void {
  if (!window.gtag) {
    return;
  }
  window.gtag('consent', 'update', {
    ad_personalization: choice,
    ad_storage: choice,
    ad_user_data: choice,
    analytics_storage: choice,
  });
  window.dataLayer = window.dataLayer ?? [];
  window.dataLayer.push({ consent: choice, event: CONSENT_UPDATE_EVENT });
}
