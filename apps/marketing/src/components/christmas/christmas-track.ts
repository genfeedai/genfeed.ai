import { pushGoogleTagManagerEvent } from '@ui/shell/google-tag-manager';
import {
  type EventPageAnalyticsProperties,
  WEBSITE_ANALYTICS_EVENTS,
  type WebsiteAnalyticsEvent,
} from '@website-src/analytics/analytics-events';
import { captureWebsiteAnalyticsEvent } from '@website-src/analytics/posthog-client';

type EventPageEvent = Extract<WebsiteAnalyticsEvent, `event_${string}`>;

/**
 * The funnel steps an ad platform can optimise and report on. They reach the
 * GTM data layer, where an ad tag only fires once the visitor's consent state
 * allows it; the other Christmas events stay in PostHog.
 */
const AD_FUNNEL_EVENTS: ReadonlySet<EventPageEvent> = new Set([
  WEBSITE_ANALYTICS_EVENTS.EVENT_CHECKOUT_STARTED,
  WEBSITE_ANALYTICS_EVENTS.EVENT_PHOTO_UPLOADED,
  WEBSITE_ANALYTICS_EVENTS.EVENT_PREVIEW_VIEWED,
]);

/** The data layer event for a paid order, counted once per thank-you page view. */
export const CHRISTMAS_PURCHASE_EVENT = 'event_purchase';

type AdFunnelProperties = Pick<
  EventPageAnalyticsProperties,
  | 'currency'
  | 'locale'
  | 'lookCount'
  | 'photos'
  | 'value'
  | 'product'
  | 'tier'
  | 'addons'
>;

function pushAdFunnelEvent(
  event: string,
  properties: AdFunnelProperties,
): void {
  // Only code-authored numbers and codes: never an email, a token or a session id.
  pushGoogleTagManagerEvent(event, {
    ...(properties.product ? { product: properties.product } : {}),
    ...(properties.tier ? { tier: properties.tier } : {}),
    ...(properties.addons ? { addons: properties.addons.join(',') } : {}),
    currency: properties.currency?.toUpperCase(),
    ...(properties.locale ? { locale: properties.locale } : {}),
    lookCount: properties.lookCount,
    photos: properties.photos,
    slug: 'christmas',
    value: properties.value,
  });
}

/** One analytics call for the Christmas pages, with the same slug on every event. */
export function trackChristmas(
  event: EventPageEvent,
  properties: Omit<EventPageAnalyticsProperties, 'slug'> = {},
): void {
  captureWebsiteAnalyticsEvent(event, { ...properties, slug: 'christmas' });
  if (AD_FUNNEL_EVENTS.has(event)) {
    pushAdFunnelEvent(event, properties);
  }
}

/**
 * A paid order, for the ad platforms only. PostHog already gets `event_paid`
 * from the server, once per order, so this does not go there a second time.
 */
export function trackChristmasPurchase(properties: AdFunnelProperties): void {
  pushAdFunnelEvent(CHRISTMAS_PURCHASE_EVENT, properties);
}

export { WEBSITE_ANALYTICS_EVENTS };
