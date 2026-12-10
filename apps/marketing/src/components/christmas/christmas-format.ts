import {
  type EventLook,
  type EventPageConfig,
  findEventPack,
  getEventPackMaxLooks,
} from '@genfeedai/contracts/constants';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';

/** `$5`, `$7.50`: prices are the same in every language, only the words around them change. */
export function formatUsd(cents: number): string {
  const dollars = cents / 100;
  return `$${Number.isInteger(dollars) ? dollars : dollars.toFixed(2)}`;
}

/** The pack most buyers are pointed to: it carries the "most popular" tag and is chosen first. */
export const MOST_POPULAR_PACK_PHOTOS = 3;

/** What a pack of `photos` costs, from the config the API served. */
export function packPrice(config: EventPageConfig, photos: number): string {
  const pack = findEventPack(config, photos);
  return pack ? formatUsd(pack.cents) : '';
}

/** Most looks a pack of `photos` can cover. */
export function maxLooksFor(config: EventPageConfig, photos: number): number {
  const pack = findEventPack(config, photos);
  return pack ? getEventPackMaxLooks(config, pack) : 1;
}

/** The look's name and line in the page language; a look this copy does not know keeps the API's English. */
export function lookText(
  copy: ChristmasCopy,
  look: Pick<EventLook, 'description' | 'key' | 'label'>,
): { description: string; label: string } {
  return (
    copy.looks.items[look.key] ?? {
      description: look.description,
      label: look.label,
    }
  );
}

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const PHOTO_MAX_BYTES = 10 * 1024 * 1024;

export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
