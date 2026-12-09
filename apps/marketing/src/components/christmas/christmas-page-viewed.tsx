'use client';

import { WEBSITE_ANALYTICS_EVENTS } from '@website-src/analytics/analytics-events';
import { useEffect } from 'react';
import type { ChristmasSurface } from './christmas-attribution';
import { trackChristmas } from './christmas-track';

const VIEW_EVENTS = {
  flow: WEBSITE_ANALYTICS_EVENTS.EVENT_PAGE_VIEWED,
  landing: WEBSITE_ANALYTICS_EVENTS.EVENT_PAGE_VIEWED,
  photos: WEBSITE_ANALYTICS_EVENTS.EVENT_PHOTOS_VIEWED,
  thanks: WEBSITE_ANALYTICS_EVENTS.EVENT_PAGE_VIEWED,
} as const;

/** Fires the view event of a Christmas page once, when it first renders in the browser. */
export default function ChristmasPageViewed({
  surface,
}: {
  surface: ChristmasSurface;
}): null {
  // use-effect-audit: ignore reports the page view to analytics once on mount
  useEffect(() => {
    trackChristmas(VIEW_EVENTS[surface], { surface });
  }, [surface]);
  return null;
}
