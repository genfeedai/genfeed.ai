import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLATFORM_FLAGS,
  parsePlatformFlags,
  resolvePlatformFlags,
} from './feature-flags.constant';
import { PRESET_CATALOG } from './preset-catalog.constant';
import { SEASONAL_PRESET_DATA } from './preset-catalog.generated';
import { resolveSeasonalPresetCollections } from './seasonal-presets.constant';

const enabled = { ...DEFAULT_PLATFORM_FLAGS, seasonal_christmas: true };

describe('seasonal preset collections', () => {
  it('keeps seasonal looks out of the permanent seed and shop catalog', () => {
    expect(SEASONAL_PRESET_DATA.length).toBeGreaterThan(0);
    const permanentKeys = new Set(PRESET_CATALOG.map((preset) => preset.key));
    for (const preset of SEASONAL_PRESET_DATA)
      expect(permanentKeys.has(preset.key)).toBe(false);
  });

  it.each([
    {},
    DEFAULT_PLATFORM_FLAGS,
    { seasonal_christmas: false },
    { seasonal_christmas: 'true' },
  ])(
    'hides seasonal collections without explicit admin enablement: %j',
    (flags) => {
      expect(resolveSeasonalPresetCollections(flags, 'image-edit')).toEqual([]);
    },
  );

  it('offers the pinned Christmas collection in the image editor after admin enablement', () => {
    expect(resolveSeasonalPresetCollections(enabled, 'image-edit')).toEqual([
      expect.objectContaining({
        key: 'christmas',
        label: 'Christmas',
        presets: SEASONAL_PRESET_DATA,
      }),
    ]);
    expect(resolveSeasonalPresetCollections(enabled, 'image')).toEqual([]);
    expect(resolveSeasonalPresetCollections(enabled, 'video')).toEqual([]);
  });

  it('persists enablement through the platform flag parser and honors the Studio parent', () => {
    expect(
      resolvePlatformFlags(parsePlatformFlags({ seasonal_christmas: true }))
        .seasonal_christmas,
    ).toBe(true);
    const flags = resolvePlatformFlags(
      parsePlatformFlags({ seasonal_christmas: true, studio: false }),
    );
    expect(flags.seasonal_christmas).toBe(false);
    expect(resolveSeasonalPresetCollections(flags, 'image-edit')).toEqual([]);
  });
});
