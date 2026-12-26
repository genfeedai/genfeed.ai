import { GIFT_ROUTES } from '@data/gift-paths';
import {
  EVENT_SLUGS,
  FILM_ADDONS,
  FILM_TIERS,
} from '@genfeedai/contracts/constants';
import { readConsentChoice } from '@ui/shell/consent';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';

const actions = [
  'started',
  'step_viewed',
  'step_completed',
  'validation_blocked',
  'submit_started',
  'upload_requested',
  'preview_requested',
  'submit_succeeded',
  'submit_failed',
] as const;
const reasons = [
  'people',
  'pets',
  'choice',
  'text',
  'descriptions',
  'photos',
  'email',
  'file_type',
  'file_size',
  'rate_limit',
  'client',
  'server',
  'network',
  'unknown',
] as const;
const stages = ['turnstile', 'upload', 'preview', 'checkout'] as const;

export interface FilmFunnelProperties {
  action: (typeof actions)[number];
  locale: MarketingLocale;
  step: number;
  reason?: (typeof reasons)[number];
  /** Set on the photo flow; absent on the film questionnaire itself. */
  product?: 'photos' | 'film';
  stage?: (typeof stages)[number];
}

const PUBLIC_START = new RegExp(
  `^/(?:(?:de|fr|es)/)?(?:christmas|${GIFT_ROUTES.join('|')})/start/?$`,
);

export function isPublicFilmStart() {
  return (
    PUBLIC_START.test(window.location.pathname) &&
    !new URLSearchParams(window.location.search).has('previewToken')
  );
}

// The photo flow opens over the Christmas pages, and a film is paid for on
// its private order page. Both can fail, so both report to the same funnel.
const CHECKOUT_PAGE = new RegExp(
  `^/(?:(?:de|fr|es)/)?(?:christmas(?:/[a-z-]+)?|(?:${EVENT_SLUGS.join('|')})/film/[^/]+)/?$`,
);

const FILM_ORDER_PAGE = new RegExp(
  `^/(?:(?:de|fr|es)/)?(?:${EVENT_SLUGS.join('|')})/film/[^/]+/?$`,
);

export function isFilmOrderStep(event: string) {
  return (
    (event === 'event_checkout_started' || event === 'event_preview_viewed') &&
    FILM_ORDER_PAGE.test(window.location.pathname)
  );
}

export function isFilmFunnelPath() {
  return (
    isPublicFilmStart() ||
    (CHECKOUT_PAGE.test(window.location.pathname) &&
      !new URLSearchParams(window.location.search).has('previewToken'))
  );
}

let regionAllowed: Promise<boolean> | undefined;
let outsideConsentRegion = false;

export function filmConsentGranted() {
  try {
    const choice = readConsentChoice(document.cookie);
    return choice === 'granted' || (choice === null && outsideConsentRegion);
  } catch {
    return false;
  }
}

// Resolve only the absence of a choice. Never replay a denied interaction
// when somebody subsequently accepts the banner.
export function withFilmConsent(send: () => void) {
  try {
    if (!isFilmFunnelPath()) return;
    if (filmConsentGranted()) return send();
    if (readConsentChoice(document.cookie)) return;
    regionAllowed ??= fetch('/api/consent-region', {
      referrerPolicy: 'no-referrer',
    })
      .then(
        async (response) =>
          response.ok && (await response.json()).isConsentRequired === false,
      )
      .catch(() => false);
    void regionAllowed
      .then((allowed) => {
        outsideConsentRegion = allowed;
        if (allowed && isFilmFunnelPath() && filmConsentGranted()) send();
      })
      .catch(() => {});
  } catch {
    // Blocked cookies or analytics must never interrupt the form.
  }
}

const locales = ['en', 'fr', 'de', 'es'] as const;
const isOneOf = (values: readonly unknown[], value: unknown) =>
  values.includes(value);

// What an event rebuilt from scratch still needs. Cookieless ingestion hashes
// the visitor from the host and user agent and drops an event without them; it
// strips the user agent again before the event is stored.
const PLUMBING = [
  '$raw_user_agent',
  '$host',
  '$timezone',
  '$timezone_offset',
  '$browser',
  '$os',
  '$device_type',
] as const;

function anonymousPlumbing(p: Record<string, unknown>) {
  return {
    ...Object.fromEntries(
      PLUMBING.filter((key) => p[key] !== undefined).map((key) => [
        key,
        p[key],
      ]),
    ),
    ...(p.distinct_id === '$posthog_cookieless'
      ? { distinct_id: p.distinct_id }
      : {}),
    $cookieless_mode: true,
    $process_person_profile: false,
  };
}

// PostHog enriches even explicit events with URL, referrer and campaign data.
// Rebuild at the transport boundary, preserving only anonymous SDK plumbing.
export function safeFilmProperties(p: Record<string, unknown>) {
  if (
    !isOneOf(actions, p.action) ||
    !isOneOf(locales, p.locale) ||
    typeof p.step !== 'number' ||
    !Number.isInteger(p.step) ||
    p.step < 1 ||
    p.step > 100
  )
    return null;
  return {
    action: p.action,
    locale: p.locale,
    step: p.step,
    ...(isOneOf(reasons, p.reason) ? { reason: p.reason } : {}),
    ...(isOneOf(stages, p.stage) ? { stage: p.stage } : {}),
    ...(isOneOf(['photos', 'film'], p.product) ? { product: p.product } : {}),
    ...anonymousPlumbing(p),
  };
}

/**
 * An event-page event sent from a private order page: the same event with
 * nothing that could name the order. Every value is checked against the codes
 * this site writes, so no URL, token, email or name can ride along.
 */
export function safeOrderProperties(p: Record<string, unknown>) {
  if (!isOneOf(EVENT_SLUGS, p.slug)) return null;
  const codes = {
    locale: locales,
    product: ['photos', 'film'],
    tier: FILM_TIERS,
    currency: ['eur', 'usd'],
    surface: ['flow', 'landing', 'photos', 'thanks'],
  } as const;
  return {
    slug: p.slug,
    ...Object.fromEntries(
      Object.entries(codes)
        .filter(([key, values]) => isOneOf(values, p[key]))
        .map(([key]) => [key, p[key]]),
    ),
    ...Object.fromEntries(
      ['value', 'photos', 'lookCount']
        .filter((key) => Number.isFinite(p[key]))
        .map((key) => [key, p[key]]),
    ),
    ...(Array.isArray(p.addons)
      ? { addons: p.addons.filter((addon) => isOneOf(FILM_ADDONS, addon)) }
      : {}),
    ...anonymousPlumbing(p),
  };
}
