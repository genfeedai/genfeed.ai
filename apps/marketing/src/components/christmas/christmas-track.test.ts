import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const captureWebsiteAnalyticsEvent = vi.fn();

vi.mock('@website-src/analytics/posthog-client', () => ({
  captureWebsiteAnalyticsEvent: (...args: unknown[]) =>
    captureWebsiteAnalyticsEvent(...args),
}));

import {
  CHRISTMAS_PURCHASE_EVENT,
  trackChristmas,
  trackChristmasPurchase,
  WEBSITE_ANALYTICS_EVENTS,
} from './christmas-track';

describe('Christmas ad funnel events', () => {
  beforeEach(() => {
    window.dataLayer = [];
    captureWebsiteAnalyticsEvent.mockReset();
  });

  afterEach(() => {
    window.dataLayer = undefined;
  });

  it('sends checkout started to the data layer with the pack price and an upper-case currency', () => {
    trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_CHECKOUT_STARTED, {
      currency: 'eur',
      lookCount: 3,
      photos: 3,
      surface: 'flow',
      value: 4.99,
    });

    expect(window.dataLayer).toEqual([
      {
        currency: 'EUR',
        event: 'event_checkout_started',
        lookCount: 3,
        photos: 3,
        slug: 'christmas',
        value: 4.99,
      },
    ]);
    expect(captureWebsiteAnalyticsEvent).toHaveBeenCalledTimes(1);
  });

  it('sends a photo upload to the data layer without a value', () => {
    trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_PHOTO_UPLOADED, {
      surface: 'flow',
    });

    expect(window.dataLayer).toEqual([
      { event: 'event_photo_uploaded', slug: 'christmas' },
    ]);
  });

  it('names the page language on every ad event, so results split by fr, de and es', () => {
    trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_PHOTO_UPLOADED, {
      locale: 'fr',
      surface: 'flow',
    });
    trackChristmasPurchase({
      currency: 'eur',
      locale: 'de',
      photos: 3,
      value: 4.99,
    });

    expect(window.dataLayer).toEqual([
      { event: 'event_photo_uploaded', locale: 'fr', slug: 'christmas' },
      {
        currency: 'EUR',
        event: CHRISTMAS_PURCHASE_EVENT,
        locale: 'de',
        photos: 3,
        slug: 'christmas',
        value: 4.99,
      },
    ]);
    expect(captureWebsiteAnalyticsEvent).toHaveBeenCalledWith(
      WEBSITE_ANALYTICS_EVENTS.EVENT_PHOTO_UPLOADED,
      { locale: 'fr', slug: 'christmas', surface: 'flow' },
    );
  });

  it('keeps every other Christmas event out of the data layer', () => {
    trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_PAGE_VIEWED, {
      surface: 'landing',
    });
    trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_SHARE_CLICKED);

    expect(window.dataLayer).toEqual([]);
    expect(captureWebsiteAnalyticsEvent).toHaveBeenCalledTimes(2);
  });

  it('sends a purchase to the data layer only, since the server already reports event_paid to PostHog', () => {
    trackChristmasPurchase({ currency: 'usd', photos: 10, value: 7.99 });

    expect(window.dataLayer).toEqual([
      {
        currency: 'USD',
        event: CHRISTMAS_PURCHASE_EVENT,
        photos: 10,
        slug: 'christmas',
        value: 7.99,
      },
    ]);
    expect(captureWebsiteAnalyticsEvent).not.toHaveBeenCalled();
  });
});
