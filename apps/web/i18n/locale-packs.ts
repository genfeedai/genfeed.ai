import type { AppLocale } from '@genfeedai/contracts/constants';
import type { IntlMessageTree } from '../src/props/providers/intl-provider.props';

type PageLoaderMap = Record<
  string,
  () => Promise<{ default: IntlMessageTree }>
>;

/**
 * A language ships as a base pack (`agent`, `common`, `ui`) plus lazy per-page
 * catalogs. The base pack loads when a viewer picks that language so English
 * readers never download it, and individual page catalogs load on demand only
 * for the active route (`AppPageIntlProvider`). A key a pack does not carry
 * still falls back to English (`fillFromEnglish`), so a missing key never
 * renders blank.
 */
const PACK_LOADERS: Partial<Record<AppLocale, () => Promise<IntlMessageTree>>> =
  {
    de: async () => {
      const [agent, common, ui] = await Promise.all([
        import('../messages/de/agent.json'),
        import('../messages/de/common.json'),
        import('../messages/de/ui.json'),
      ]);
      return {
        agent: agent.default,
        common: common.default,
        ui: ui.default,
      };
    },
    es: async () => {
      const [agent, common, ui] = await Promise.all([
        import('../messages/es/agent.json'),
        import('../messages/es/common.json'),
        import('../messages/es/ui.json'),
      ]);
      return {
        agent: agent.default,
        common: common.default,
        ui: ui.default,
      };
    },
    fr: async () => {
      const [agent, common, ui] = await Promise.all([
        import('../messages/fr/agent.json'),
        import('../messages/fr/common.json'),
        import('../messages/fr/ui.json'),
      ]);
      return {
        agent: agent.default,
        common: common.default,
        ui: ui.default,
      };
    },
  };

const PAGE_LOADER_MAPS: Partial<
  Record<AppLocale, () => Promise<PageLoaderMap>>
> = {
  de: async () => (await import('../messages/de/pages')).default,
  es: async () => (await import('../messages/es/pages')).default,
  fr: async () => (await import('../messages/fr/pages')).default,
};

const resolvedPageLoaderMaps = new Map<AppLocale, Promise<PageLoaderMap>>();

function getPageLoaderMap(locale: AppLocale): Promise<PageLoaderMap> | null {
  const loader = PAGE_LOADER_MAPS[locale];
  if (!loader) {
    return null;
  }
  const cached = resolvedPageLoaderMaps.get(locale);
  if (cached) {
    return cached;
  }
  const promise = loader().catch((error) => {
    resolvedPageLoaderMaps.delete(locale);
    throw error;
  });
  resolvedPageLoaderMaps.set(locale, promise);
  return promise;
}

/** The translated shared namespaces (`agent`, `common`, `ui`) for `locale`, or `null` when it has no pack. */
export async function loadLocalePack(
  locale: AppLocale,
): Promise<IntlMessageTree | null> {
  const load = PACK_LOADERS[locale];
  return load ? load() : null;
}

/** One translated page catalog for `locale`, or `null` when the locale or page is English-only. */
export async function loadLocalePage(
  locale: AppLocale,
  pageKey: string,
): Promise<IntlMessageTree | null> {
  const loadersPromise = getPageLoaderMap(locale);
  if (!loadersPromise) {
    return null;
  }
  const loaders = await loadersPromise;
  const loadPage = Object.hasOwn(loaders, pageKey)
    ? loaders[pageKey]
    : undefined;
  if (!loadPage) {
    return null;
  }
  const mod = await loadPage();
  return mod.default;
}

/** Whether `locale` ships a pack. English and the pseudo-locale do not. */
export function hasLocalePack(locale: AppLocale): boolean {
  return locale in PACK_LOADERS;
}
