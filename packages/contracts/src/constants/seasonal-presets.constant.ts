import { EVENT_PAGES } from './event-pages.constant';
import type { PlatformFlagKey } from './feature-flags.constant';
import { SEASONAL_PRESET_DATA } from './preset-catalog.generated';

export type SeasonalPreset = (typeof SEASONAL_PRESET_DATA)[number];

/** Separate collections: never part of the evergreen seed or shop catalog. */
export const SEASONAL_PRESET_COLLECTIONS = [
  {
    key: 'christmas',
    label: EVENT_PAGES.christmas.label,
    flag: 'seasonal_christmas' satisfies PlatformFlagKey,
    presets: SEASONAL_PRESET_DATA.filter((preset) =>
      EVENT_PAGES.christmas.looks.some((look) => look.key === preset.key),
    ),
  },
] as const;

/** Only an explicit operator enablement offers a collection in its matching editor. */
export function resolveSeasonalPresetCollections(
  flags: Readonly<Record<string, unknown>>,
  type: string,
) {
  return SEASONAL_PRESET_COLLECTIONS.filter(
    (collection) =>
      flags.studio !== false &&
      flags[collection.flag] === true &&
      collection.presets.some((preset) => preset.type === type),
  ).map((collection) => ({
    ...collection,
    presets: collection.presets.filter((preset) => preset.type === type),
  }));
}
