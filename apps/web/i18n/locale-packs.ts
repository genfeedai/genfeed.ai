import type { AppLocale } from '@genfeedai/contracts/constants';
import type { IntlMessageTree } from '../src/props/providers/intl-provider.props';

/**
 * A language ships as a pack per namespace. A pack loads when a viewer picks
 * that language, so English readers never download it. The packs translate
 * every key except the English-only admin console pages (see
 * `locale-packs.test.ts`); a key a pack does not carry still falls back to
 * English (`fillFromEnglish`), so a missing key never renders blank.
 */
const PACK_LOADERS: Partial<Record<AppLocale, () => Promise<IntlMessageTree>>> =
  {
    de: async () => ({
      agent: (await import('../messages/de/agent.json')).default,
      common: (await import('../messages/de/common.json')).default,
      pages: (await import('../messages/de/pages')).default,
      ui: (await import('../messages/de/ui.json')).default,
    }),
    es: async () => ({
      agent: (await import('../messages/es/agent.json')).default,
      common: (await import('../messages/es/common.json')).default,
      pages: (await import('../messages/es/pages')).default,
      ui: (await import('../messages/es/ui.json')).default,
    }),
    fr: async () => ({
      agent: (await import('../messages/fr/agent.json')).default,
      common: (await import('../messages/fr/common.json')).default,
      pages: (await import('../messages/fr/pages')).default,
      ui: (await import('../messages/fr/ui.json')).default,
    }),
  };

/** The translated messages for `locale`, or `null` when it has no pack. */
export async function loadLocalePack(
  locale: AppLocale,
): Promise<IntlMessageTree | null> {
  const load = PACK_LOADERS[locale];
  return load ? load() : null;
}

/** Whether `locale` ships a pack. English and the pseudo-locale do not. */
export function hasLocalePack(locale: AppLocale): boolean {
  return locale in PACK_LOADERS;
}
