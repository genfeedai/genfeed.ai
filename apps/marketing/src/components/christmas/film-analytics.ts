import { CONSENT_CHANGE_EVENT } from '@ui/shell/consent';
import { WEBSITE_ANALYTICS_EVENTS } from '@website-src/analytics/analytics-events';
import {
  type FilmFunnelProperties,
  withFilmConsent,
} from '@website-src/analytics/film-funnel';
import {
  captureWebsiteAnalyticsEvent,
  isWebsiteAnalyticsEnabled,
} from '@website-src/analytics/posthog-client';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { useEffect, useEffectEvent, useRef } from 'react';
import { EventApiError } from './christmas-api';

export function filmFailure(error: unknown): FilmFunnelProperties['reason'] {
  if (error instanceof EventApiError) {
    if (error.status === 429) return 'rate_limit';
    if (error.status >= 500) return 'server';
    if (error.status >= 400) return 'client';
  }
  return error instanceof TypeError ? 'network' : 'unknown';
}

export function useFilmAnalytics(
  locale: MarketingLocale,
  step: number,
  isPrivate: boolean,
) {
  const started = useRef(false);
  const last = useRef<{
    step: number;
    blocked?: FilmFunnelProperties['reason'];
  } | null>(null);

  function track(
    action: FilmFunnelProperties['action'],
    reason?: FilmFunnelProperties['reason'],
    stage?: FilmFunnelProperties['stage'],
  ) {
    if (isPrivate || !isWebsiteAnalyticsEnabled()) return;
    withFilmConsent(() => {
      const send = (properties: FilmFunnelProperties) =>
        captureWebsiteAnalyticsEvent(
          WEBSITE_ANALYTICS_EVENTS.FILM_QUESTIONNAIRE,
          properties,
        );
      if (!started.current) {
        started.current = true;
        send({ action: 'started', locale, step });
      }
      send({
        action,
        locale,
        step,
        ...(reason ? { reason } : {}),
        ...(stage ? { stage } : {}),
      });
    });
  }

  // The banner can close without the questionnaire rendering again. Start
  // with the visible step only, never the answers given before consent.
  const onConsentChange = useEffectEvent(() => {
    if (!started.current) track('step_viewed');
  });

  // use-effect-audit: ignore subscribes to the shared consent banner
  useEffect(() => {
    window.addEventListener(CONSENT_CHANGE_EVENT, onConsentChange);
    return () =>
      window.removeEventListener(CONSENT_CHANGE_EVENT, onConsentChange);
  }, []);

  // Observe the committed step, including history navigation and clamped
  // deep links. A disabled Next cannot report clicks. Count the transition
  // into a blocked state once, never individual keystrokes or failed clicks.
  function observe(blocked?: FilmFunnelProperties['reason']) {
    const changed = last.current?.step !== step;
    if (changed) track('step_viewed');
    if (blocked && (changed || last.current?.blocked !== blocked))
      track('validation_blocked', blocked);
    last.current = { step, blocked };
  }
  return { track, observe };
}
