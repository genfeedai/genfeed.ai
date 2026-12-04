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
    de: async () => {
      const [agent, common, pages, ui] = await Promise.all([
        import('../messages/de/agent.json'),
        import('../messages/de/common.json'),
        import('../messages/de/pages'),
        import('../messages/de/ui.json'),
      ]);
      return {
        agent: agent.default,
        common: common.default,
        pages: pages.default,
        ui: ui.default,
      };
    },
    es: async () => {
      const [agent, common, pages, ui] = await Promise.all([
        import('../messages/es/agent.json'),
        import('../messages/es/common.json'),
        import('../messages/es/pages'),
        import('../messages/es/ui.json'),
      ]);
      return {
        agent: agent.default,
        common: common.default,
        pages: pages.default,
        ui: ui.default,
      };
    },
    fr: async () => {
      const [agent, common, pages, ui] = await Promise.all([
        import('../messages/fr/agent.json'),
        import('../messages/fr/common.json'),
        import('../messages/fr/pages'),
        import('../messages/fr/ui.json'),
      ]);
      return {
        agent: agent.default,
        common: common.default,
        pages: pages.default,
        ui: ui.default,
      };
    },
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
