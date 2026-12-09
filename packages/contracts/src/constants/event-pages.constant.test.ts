import { describe, expect, it } from 'vitest';
import {
  EVENT_PAGES,
  getEventOrderAmountCents,
  isEventSlug,
} from './event-pages.constant';

describe('EVENT_PAGES', () => {
  it('keeps every look key unique and prefixed with its event slug', () => {
    for (const config of Object.values(EVENT_PAGES)) {
      const keys = config.looks.map((look) => look.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const key of keys) {
        expect(key.startsWith(`${config.slug}-`)).toBe(true);
      }
    }
  });

  it('offers the six Christmas looks', () => {
    expect(EVENT_PAGES.christmas.looks.map((look) => look.key)).toEqual([
      'christmas-card',
      'christmas-fireside',
      'christmas-santa-hat-selfie',
      'christmas-snow-globe',
      'christmas-ugly-sweater',
      'christmas-winter-walk',
    ]);
  });

  it('gives every look a cover on the public CDN named after its key', () => {
    for (const look of EVENT_PAGES.christmas.looks) {
      expect(look.coverUrl).toBe(
        `https://cdn.genfeed.ai/assets/cards/presets/${look.key}.webp`,
      );
    }
  });

  it('prices the first look in full and each extra look at the extra price', () => {
    const config = EVENT_PAGES.christmas;
    expect(getEventOrderAmountCents(config, 0)).toBe(0);
    expect(getEventOrderAmountCents(config, 1)).toBe(500);
    expect(getEventOrderAmountCents(config, 3)).toBe(900);
    expect(getEventOrderAmountCents(config, 6)).toBe(1500);
  });

  it('recognises only configured slugs', () => {
    expect(isEventSlug('christmas')).toBe(true);
    expect(isEventSlug('toString')).toBe(false);
    expect(isEventSlug('easter')).toBe(false);
  });
});
