import { GIFT_ROUTES } from '@data/gift-paths';
import { readConsentChoice } from '@ui/shell/consent';
import { parseJsonResponse } from '@website-src/api/parse-json-response';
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
const stages = ['turnstile', 'upload', 'preview'] as const;

export interface FilmFunnelProperties {
  action: (typeof actions)[number];
  locale: MarketingLocale;
  step: number;
  reason?: (typeof reasons)[number];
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
    if (!isPublicFilmStart()) return;
    if (filmConsentGranted()) return send();
    if (readConsentChoice(document.cookie)) return;
    regionAllowed ??= fetch('/api/consent-region', {
      referrerPolicy: 'no-referrer',
    })
      .then(
        async (response) =>
          response.ok &&
          (await parseJsonResponse<{ isConsentRequired?: unknown }>(response))
            ?.isConsentRequired === false,
      )
      .catch(() => false);
    void regionAllowed
      .then((allowed) => {
        outsideConsentRegion = allowed;
        if (allowed && isPublicFilmStart() && filmConsentGranted()) send();
      })
      .catch(() => {});
  } catch {
    // Blocked cookies or analytics must never interrupt the form.
  }
}

// PostHog enriches even explicit events with URL, referrer and campaign data.
// Rebuild at the transport boundary, preserving only anonymous SDK plumbing.
export function safeFilmProperties(p: Record<string, unknown>) {
  if (
    !actions.some((x) => x === p.action) ||
    !['en', 'fr', 'de', 'es'].some((x) => x === p.locale) ||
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
    ...(reasons.some((x) => x === p.reason) ? { reason: p.reason } : {}),
    ...(stages.some((x) => x === p.stage) ? { stage: p.stage } : {}),
    ...(p.distinct_id === '$posthog_cookieless'
      ? { distinct_id: p.distinct_id }
      : {}),
    $cookieless_mode: true,
    $process_person_profile: false,
  };
}
