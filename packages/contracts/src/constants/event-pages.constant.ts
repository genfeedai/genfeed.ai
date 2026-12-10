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
 * Packs (1, 3 and 10 photos at $2.99, $4.99 and $7.99) were approved by Vincent on
 * 2026-12-10; the link lifetime is still a placeholder.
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

/** A pack of photos at one price: the buyer picks the looks, the photos are split across them. */
export interface EventPack {
  cents: number;
  photos: number;
}

export interface EventPagePricing {
  currency: 'usd';
  /** Smallest pack first. */
  packs: readonly EventPack[];
}

export interface EventPageConfig {
  slug: EventSlug;
  label: string;
  pricing: EventPagePricing;
  /** Days the private photo link works. */
  linkTtlDays: number;
  looks: EventLook[];
}

export const EVENT_PAGES: Record<EventSlug, EventPageConfig> = {
  christmas: {
    slug: 'christmas',
    label: 'Christmas',
    pricing: {
      currency: 'usd',
      packs: [
        { cents: 299, photos: 1 },
        { cents: 499, photos: 3 },
        { cents: 799, photos: 10 },
      ],
    },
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

/** The pack with exactly this many photos, or undefined when the event does not sell one. */
export function findEventPack(
  config: EventPageConfig,
  photos: number,
): EventPack | undefined {
  return config.pricing.packs.find((pack) => pack.photos === photos);
}

/** Most looks a pack can cover: one photo per look at least, and never more looks than the event has. */
export function getEventPackMaxLooks(
  config: EventPageConfig,
  pack: EventPack,
): number {
  return Math.min(pack.photos, config.looks.length);
}

/**
 * Splits a pack's photos across the chosen looks as evenly as possible; the
 * first looks take the extra photos. 10 photos over 6 looks is 2, 2, 2, 2, 1, 1.
 */
export function splitEventPhotos(
  lookKeys: readonly string[],
  photos: number,
): Array<{ count: number; lookKey: string }> {
  if (lookKeys.length === 0 || photos <= 0) {
    return [];
  }
  const base = Math.floor(photos / lookKeys.length);
  const extra = photos % lookKeys.length;
  return lookKeys.map((lookKey, index) => ({
    count: base + (index < extra ? 1 : 0),
    lookKey,
  }));
}
