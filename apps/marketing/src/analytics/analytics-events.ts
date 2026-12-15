import type { EventSlug } from '@genfeedai/contracts/constants';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';

import type { FilmFunnelProperties } from './film-funnel';

/**
 * PostHog product-analytics event taxonomy for the marketing website.
 *
 * This is the single source of truth for every event genfeed.ai (the public
 * site) emits. Pageviews are captured automatically by the PostHog client on
 * history changes; the events below are CTA-derived conversions only.
 *
 * Privacy contract: property values are restricted to code-authored tracking
 * slugs (`trackingName`, `action`) — never visitor input or free text.
 */
export const WEBSITE_ANALYTICS_EVENTS = {
  BRAND_OS_AUTH_HANDOFF: 'brand_os_auth_handoff',
  BRAND_OS_CTA_VIEWED: 'brand_os_cta_viewed',
  BRAND_OS_INTAKE_STARTED: 'brand_os_intake_started',
  BRAND_OS_PREVIEW_COMPLETED: 'brand_os_preview_completed',
  ARTICLE_CTA_CLICKED: 'article_cta_clicked',
  BOOK_CALL: 'book_call',
  CALL_BOOKED: 'call_booked',
  CONNECT_AGENT: 'connect_agent',
  CTA_CLICK: 'cta_click',
  EVENT_CHECKOUT_STARTED: 'event_checkout_started',
  EVENT_DISCOVER_CLICKED: 'event_discover_clicked',
  EVENT_DOWNLOAD_CLICKED: 'event_download_clicked',
  EVENT_MORE_LOOKS_CLICKED: 'event_more_looks_clicked',
  EVENT_PAGE_VIEWED: 'event_page_viewed',
  EVENT_PREVIEW_VIEWED: 'event_preview_viewed',
  EVENT_PHOTO_UPLOADED: 'event_photo_uploaded',
  EVENT_PHOTOS_VIEWED: 'event_photos_viewed',
  EVENT_SHARE_CLICKED: 'event_share_clicked',
  FILM_QUESTIONNAIRE: 'film_questionnaire',
  START_SIGNUP: 'start_signup',
  YOUTUBE_CLIPPER_ANALYSIS_COMPLETED: 'youtube_clipper_analysis_completed',
  YOUTUBE_CLIPPER_AUTH_HANDOFF: 'youtube_clipper_auth_handoff',
  YOUTUBE_CLIPPER_PREVIEW_COMPLETED: 'youtube_clipper_preview_completed',
  YOUTUBE_CLIPPER_PREVIEW_REQUESTED: 'youtube_clipper_preview_requested',
  YOUTUBE_CLIPPER_TOOL_SUBMITTED: 'youtube_clipper_tool_submitted',
  YOUTUBE_CLIPPER_TOOL_VIEWED: 'youtube_clipper_tool_viewed',
  YOUTUBE_LONG_FORM_COMPLETED: 'youtube_long_form_completed',
  YOUTUBE_LONG_FORM_SUBMITTED: 'youtube_long_form_submitted',
  YOUTUBE_LONG_FORM_VIEWED: 'youtube_long_form_viewed',
  YOUTUBE_OUTLIERS_COMPLETED: 'youtube_outliers_completed',
  YOUTUBE_OUTLIERS_SUBMITTED: 'youtube_outliers_submitted',
  YOUTUBE_OUTLIERS_VIEWED: 'youtube_outliers_viewed',
  VIEW_PRICING: 'view_pricing',
} as const;

export type WebsiteAnalyticsEvent =
  (typeof WEBSITE_ANALYTICS_EVENTS)[keyof typeof WEBSITE_ANALYTICS_EVENTS];

export type WebsiteCtaAnalyticsEvent =
  | typeof WEBSITE_ANALYTICS_EVENTS.BOOK_CALL
  | typeof WEBSITE_ANALYTICS_EVENTS.CONNECT_AGENT
  | typeof WEBSITE_ANALYTICS_EVENTS.CTA_CLICK
  | typeof WEBSITE_ANALYTICS_EVENTS.START_SIGNUP
  | typeof WEBSITE_ANALYTICS_EVENTS.VIEW_PRICING;

/** Bounded, code-authored properties attached to a tracked CTA click. */
export type WebsiteCtaPayload = Record<
  string,
  boolean | number | string | undefined
>;

/**
 * The seasonal event pages (genfeed.ai/christmas). Only code-authored slugs
 * and counts: never an email, a photo, a token or a look the visitor typed.
 */
export interface EventPageAnalyticsProperties {
  readonly slug: EventSlug;
  readonly product?: 'photos' | 'film';
  readonly tier?: string;
  readonly addons?: string[];
  /** ISO 4217 code of `value`, lowercase as the events API names it. */
  readonly currency?: 'eur' | 'usd';
  /** The language of the page the event happened on. */
  readonly locale?: MarketingLocale;
  readonly lookCount?: number;
  readonly photos?: number;
  readonly surface?: 'flow' | 'landing' | 'photos' | 'thanks';
  /** The pack price in whole currency units (2.99, not 299). */
  readonly value?: number;
}

export interface WebsiteAnalyticsEventProperties {
  [WEBSITE_ANALYTICS_EVENTS.FILM_QUESTIONNAIRE]: FilmFunnelProperties;
  [WEBSITE_ANALYTICS_EVENTS.EVENT_CHECKOUT_STARTED]: EventPageAnalyticsProperties;
  [WEBSITE_ANALYTICS_EVENTS.EVENT_DISCOVER_CLICKED]: EventPageAnalyticsProperties;
  [WEBSITE_ANALYTICS_EVENTS.EVENT_DOWNLOAD_CLICKED]: EventPageAnalyticsProperties;
  [WEBSITE_ANALYTICS_EVENTS.EVENT_MORE_LOOKS_CLICKED]: EventPageAnalyticsProperties;
  [WEBSITE_ANALYTICS_EVENTS.EVENT_PAGE_VIEWED]: EventPageAnalyticsProperties;
  [WEBSITE_ANALYTICS_EVENTS.EVENT_PREVIEW_VIEWED]: EventPageAnalyticsProperties;
  [WEBSITE_ANALYTICS_EVENTS.EVENT_PHOTO_UPLOADED]: EventPageAnalyticsProperties;
  [WEBSITE_ANALYTICS_EVENTS.EVENT_PHOTOS_VIEWED]: EventPageAnalyticsProperties;
  [WEBSITE_ANALYTICS_EVENTS.EVENT_SHARE_CLICKED]: EventPageAnalyticsProperties;
  [WEBSITE_ANALYTICS_EVENTS.ARTICLE_CTA_CLICKED]: {
    readonly articleSlug: string;
    readonly skillSlug: string;
    readonly action: 'skill' | 'pro' | 'agent' | 'mcp' | 'copy_install';
  };
  [WEBSITE_ANALYTICS_EVENTS.BRAND_OS_AUTH_HANDOFF]: {
    readonly authMode: 'sign_in' | 'sign_up';
  };
  [WEBSITE_ANALYTICS_EVENTS.BRAND_OS_CTA_VIEWED]: {
    readonly surface: 'brand_os';
  };
  [WEBSITE_ANALYTICS_EVENTS.BRAND_OS_INTAKE_STARTED]: {
    readonly intakeKind: 'manual' | 'url';
  };
  [WEBSITE_ANALYTICS_EVENTS.BRAND_OS_PREVIEW_COMPLETED]: {
    readonly outcome: 'blocked' | 'error' | 'partial' | 'ready';
  };
  [WEBSITE_ANALYTICS_EVENTS.BOOK_CALL]: WebsiteCtaPayload;
  /** A slot confirmed in the embedded calendar, not just a click toward it. */
  [WEBSITE_ANALYTICS_EVENTS.CALL_BOOKED]: {
    readonly surface: 'done_with_you';
  };
  [WEBSITE_ANALYTICS_EVENTS.CONNECT_AGENT]: WebsiteCtaPayload;
  [WEBSITE_ANALYTICS_EVENTS.CTA_CLICK]: WebsiteCtaPayload;
  [WEBSITE_ANALYTICS_EVENTS.START_SIGNUP]: WebsiteCtaPayload;
  [WEBSITE_ANALYTICS_EVENTS.VIEW_PRICING]: WebsiteCtaPayload;
  [WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_ANALYSIS_COMPLETED]: {
    readonly outcome: 'failed' | 'ready';
  };
  [WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_AUTH_HANDOFF]: {
    readonly authMode: 'sign_in' | 'sign_up';
  };
  [WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_PREVIEW_COMPLETED]: {
    readonly outcome: 'failed' | 'ready';
  };
  [WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_PREVIEW_REQUESTED]: {
    readonly recommendationRank: 1 | 2 | 3;
  };
  [WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_TOOL_SUBMITTED]: {
    readonly surface: 'youtube_clipper';
  };
  [WEBSITE_ANALYTICS_EVENTS.YOUTUBE_CLIPPER_TOOL_VIEWED]: {
    readonly surface: 'youtube_clipper';
  };
  [WEBSITE_ANALYTICS_EVENTS.YOUTUBE_LONG_FORM_COMPLETED]: {
    readonly outcome: 'failed' | 'ready';
    readonly outputType:
      | 'article'
      | 'linkedin-article'
      | 'x-article'
      | 'newsletter';
  };
  [WEBSITE_ANALYTICS_EVENTS.YOUTUBE_LONG_FORM_SUBMITTED]: {
    readonly outputType:
      | 'article'
      | 'linkedin-article'
      | 'x-article'
      | 'newsletter';
  };
  [WEBSITE_ANALYTICS_EVENTS.YOUTUBE_LONG_FORM_VIEWED]: {
    readonly surface: 'youtube_long_form';
  };
  [WEBSITE_ANALYTICS_EVENTS.YOUTUBE_OUTLIERS_COMPLETED]: {
    readonly outcome: 'failed' | 'ready';
    readonly status?: 'insufficient_data' | 'ready' | 'zero_baseline';
  };
  [WEBSITE_ANALYTICS_EVENTS.YOUTUBE_OUTLIERS_SUBMITTED]: {
    readonly surface: 'youtube_outliers';
  };
  [WEBSITE_ANALYTICS_EVENTS.YOUTUBE_OUTLIERS_VIEWED]: {
    readonly surface: 'youtube_outliers';
  };
}

const BOOK_CALL_ACTIONS = new Set([
  'book_call',
  'book_demo',
  'demo',
  'schedule_call',
]);

const CONNECT_AGENT_ACTIONS = new Set(['connect_agent']);

const SIGNUP_ACTIONS = new Set([
  'core_cta',
  'get_started',
  'sign_up',
  'signup',
  'start_free',
  'start_signup',
]);

const PRICING_ACTIONS = new Set([
  'pricing',
  'pricing_cta',
  'view_plans',
  'view_pricing',
]);

function matchesActionPrefix(action: string, candidates: Set<string>): boolean {
  for (const candidate of candidates) {
    if (
      action === candidate ||
      action.startsWith(`${candidate}_`) ||
      action.startsWith(`${candidate}-`)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Map a tracked CTA click to the analytics events it represents: always
 * `cta_click`, plus the conversion intent (book a call, connect an agent,
 * start signup, view pricing) derived from the CTA's `action` slug.
 */
export function deriveWebsiteEventsFromCta(
  payload: WebsiteCtaPayload | undefined,
): WebsiteCtaAnalyticsEvent[] {
  const action =
    typeof payload?.action === 'string' ? payload.action.toLowerCase() : '';

  if (matchesActionPrefix(action, BOOK_CALL_ACTIONS)) {
    return [
      WEBSITE_ANALYTICS_EVENTS.CTA_CLICK,
      WEBSITE_ANALYTICS_EVENTS.BOOK_CALL,
    ];
  }

  if (matchesActionPrefix(action, CONNECT_AGENT_ACTIONS)) {
    return [
      WEBSITE_ANALYTICS_EVENTS.CTA_CLICK,
      WEBSITE_ANALYTICS_EVENTS.CONNECT_AGENT,
    ];
  }

  if (matchesActionPrefix(action, SIGNUP_ACTIONS)) {
    return [
      WEBSITE_ANALYTICS_EVENTS.CTA_CLICK,
      WEBSITE_ANALYTICS_EVENTS.START_SIGNUP,
    ];
  }

  if (matchesActionPrefix(action, PRICING_ACTIONS)) {
    return [
      WEBSITE_ANALYTICS_EVENTS.CTA_CLICK,
      WEBSITE_ANALYTICS_EVENTS.VIEW_PRICING,
    ];
  }

  return [WEBSITE_ANALYTICS_EVENTS.CTA_CLICK];
}
