import { EVENT_PAGES, MODEL_KEYS } from '@genfeedai/contracts/constants';
import { SEASONAL_PRESET_DATA } from '@genfeedai/contracts/constants/preset-catalog.generated';
import { describe, expect, it } from 'vitest';
import {
  EVENT_LOOK_GENERATION,
  findEventLookGeneration,
} from './event-look-generation';

describe('EVENT_LOOK_GENERATION', () => {
  it('has a prompt for every look of every event page and nothing else', () => {
    for (const [slug, config] of Object.entries(EVENT_PAGES)) {
      const configured = Object.keys(
        EVENT_LOOK_GENERATION[slug as keyof typeof EVENT_PAGES],
      ).sort();
      expect(configured).toEqual(config.looks.map((look) => look.key).sort());
    }
  });

  it('asks every look to keep the face recognisable', () => {
    for (const looks of Object.values(EVENT_LOOK_GENERATION)) {
      for (const look of Object.values(looks)) {
        expect(look.prompt).toContain(
          'clearly recognisable as the same person',
        );
      }
    }
  });

  it('asks every look for a happy smile and rules out a serious face', () => {
    for (const looks of Object.values(EVENT_LOOK_GENERATION)) {
      for (const look of Object.values(looks)) {
        expect(look.prompt).toContain('big warm natural smile');
        expect(look.negativePrompt).toContain('serious expression');
      }
    }
  });

  it('shoots every look as a natural iPhone photo, with a light flattering touch', () => {
    for (const looks of Object.values(EVENT_LOOK_GENERATION)) {
      for (const look of Object.values(looks)) {
        expect(look.prompt).toContain('Shot on an iPhone, HD but natural');
        expect(look.prompt).toContain('light flattering touch');
        expect(look.prompt).not.toContain('nothing altered or beautified');
        expect(look.negativePrompt).toContain('cgi look');
      }
    }
  });

  it('reads every look prompt verbatim from the pinned seasonal catalog', () => {
    for (const preset of SEASONAL_PRESET_DATA) {
      expect(findEventLookGeneration('christmas', preset.key)?.prompt).toBe(
        preset.prompt,
      );
    }
  });

  it('finds a configured look and returns nothing for an unknown key', () => {
    expect(findEventLookGeneration('christmas', 'christmas-card')?.model).toBe(
      MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3,
    );
    expect(findEventLookGeneration('christmas', 'toString')).toBeUndefined();
  });
});
