import {
  type EventPageAnalyticsProperties,
  WEBSITE_ANALYTICS_EVENTS,
  type WebsiteAnalyticsEvent,
} from '@website-src/analytics/analytics-events';
import { captureWebsiteAnalyticsEvent } from '@website-src/analytics/posthog-client';

type EventPageEvent = Extract<WebsiteAnalyticsEvent, `event_${string}`>;

/** One analytics call for the Christmas pages, with the same slug on every event. */
export function trackChristmas(
  event: EventPageEvent,
  properties: Omit<EventPageAnalyticsProperties, 'slug'> = {},
): void {
  captureWebsiteAnalyticsEvent(event, { ...properties, slug: 'christmas' });
}

export { WEBSITE_ANALYTICS_EVENTS };
