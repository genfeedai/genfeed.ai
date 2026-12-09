/**
 * Event landing pages (genfeed.ai/<slug>): one page per season, one photo in,
 * a set of looks out, paid once with no account.
 *
 * This file is the public half and is safe to ship to the browser. The prompts
 * and models that make each look are server-only; they live in
 * `apps/server/api/src/events/event-look-generation.ts`.
 *
 * Look keys never change: orders store them. The same looks exist as presets
 * in genfeedai/catalog (group `seasonal`) under the same keys.
 * Prices and the link lifetime are placeholders until Vincent decides them.
 */

export type EventSlug = 'christmas';

export interface EventLook {
  /** Stable, never renamed. */
  key: string;
  label: string;
  description: string;
  /** Example image shown on the landing page tile. */
  coverUrl?: string;
}

export interface EventPagePricing {
  currency: 'usd';
  /** Price of the first look in an order. */
  firstLookCents: number;
  /** Price of every further look, in the same order or added later. */
  extraLookCents: number;
}

export interface EventPageConfig {
  slug: EventSlug;
  label: string;
  photosPerLook: number;
  pricing: EventPagePricing;
  /** Days the private photo link works. */
  linkTtlDays: number;
  looks: EventLook[];
}

export const EVENT_PAGES: Record<EventSlug, EventPageConfig> = {
  christmas: {
    slug: 'christmas',
    label: 'Christmas',
    photosPerLook: 3,
    pricing: { currency: 'usd', firstLookCents: 500, extraLookCents: 200 },
    linkTtlDays: 30,
    looks: [
      {
        key: 'christmas-card',
        label: 'Christmas card',
        description: 'Red and gold studio portrait',
        coverUrl:
          'https://cdn.genfeed.ai/assets/cards/presets/christmas-card.webp',
      },
      {
        key: 'christmas-fireside',
        label: 'Cozy fireside',
        description: 'Warm light, knit blanket',
        coverUrl:
          'https://cdn.genfeed.ai/assets/cards/presets/christmas-fireside.webp',
      },
      {
        key: 'christmas-santa-hat-selfie',
        label: 'Santa hat selfie',
        description: 'Bright, playful, made to share',
        coverUrl:
          'https://cdn.genfeed.ai/assets/cards/presets/christmas-santa-hat-selfie.webp',
      },
      {
        key: 'christmas-snow-globe',
        label: 'Snow globe',
        description: 'You inside a winter scene',
        coverUrl:
          'https://cdn.genfeed.ai/assets/cards/presets/christmas-snow-globe.webp',
      },
      {
        key: 'christmas-ugly-sweater',
        label: 'Ugly sweater',
        description: 'The family chat favourite',
        coverUrl:
          'https://cdn.genfeed.ai/assets/cards/presets/christmas-ugly-sweater.webp',
      },
      {
        key: 'christmas-winter-walk',
        label: 'Winter walk',
        description: 'Snowy street at dusk',
        coverUrl:
          'https://cdn.genfeed.ai/assets/cards/presets/christmas-winter-walk.webp',
      },
    ],
  },
};

export const EVENT_SLUGS = Object.keys(EVENT_PAGES) as EventSlug[];

export function isEventSlug(value: string): value is EventSlug {
  const slugs: readonly string[] = EVENT_SLUGS;
  return slugs.includes(value);
}

/** Total in cents for a set of looks: the first at full price, the rest at the extra price. */
export function getEventOrderAmountCents(
  config: EventPageConfig,
  lookCount: number,
): number {
  if (lookCount <= 0) return 0;
  return (
    config.pricing.firstLookCents +
    (lookCount - 1) * config.pricing.extraLookCents
  );
}
