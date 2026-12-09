import {
  type EventLook,
  type EventPageConfig,
  getEventOrderAmountCents,
} from '@genfeedai/contracts/constants';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';

/** `$5`, `$7.50`: prices are the same in every language, only the words around them change. */
export function formatUsd(cents: number): string {
  const dollars = cents / 100;
  return `$${Number.isInteger(dollars) ? dollars : dollars.toFixed(2)}`;
}

/** What the order costs for `lookCount` looks, from the config the API served. */
export function orderPrice(config: EventPageConfig, lookCount: number): string {
  return formatUsd(getEventOrderAmountCents(config, lookCount));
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
