import { PRODUCTION_VOCABULARY } from '@genfeedai/contracts/constants/production-vocabulary.constant';
import { describe, expect, it } from 'vitest';
import dePageLoaders from '../messages/de/pages';
import agent from '../messages/en/agent.json';
import common from '../messages/en/common.json';
import pages from '../messages/en/pages';
import ui from '../messages/en/ui.json';
import esPageLoaders from '../messages/es/pages';
import frPageLoaders from '../messages/fr/pages';
import { loadLocalePack, loadLocalePage } from './locale-packs';

type Tree = { readonly [key: string]: Tree | string };

const PAGE_LOADERS_BY_LOCALE = {
  de: dePageLoaders,
  es: esPageLoaders,
  fr: frPageLoaders,
} as const;

function flatten(tree: Tree, prefix = ''): Record<string, string> {
  const entries: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === 'string') {
      entries[`${prefix}${key}`] = value;
    } else {
      Object.assign(entries, flatten(value, `${prefix}${key}.`));
    }
  }
  return entries;
}

/**
 * The argument names and rich-text tags a message needs. Arguments of an ICU
 * plural or select count, and so do those nested in its branches. The words
 * that make up a branch do not.
 */
function placeholders(message: string): string[] {
  const names: string[] = [];

  const walk = (text: string): void => {
    let index = 0;
    while (index < text.length) {
      if (text[index] !== '{') {
        index += 1;
        continue;
      }
      const end = closingBrace(text, index);
      const inner = text.slice(index + 1, end);
      const argument = inner.match(
        /^\s*(\w+)\s*(?:,\s*(?:plural|select|selectordinal)\s*,([\s\S]*))?$/,
      );
      if (argument) {
        names.push(argument[1]);
        walkBranches(argument[2] ?? '');
      }
      index = end + 1;
    }
  };

  const walkBranches = (rest: string): void => {
    let index = 0;
    for (;;) {
      const branch = /\s*(?:=\d+|\w+)\s*\{/y;
      branch.lastIndex = index;
      const found = branch.exec(rest);
      if (!found) return;
      const open = found.index + found[0].length - 1;
      const end = closingBrace(rest, open);
      walk(rest.slice(open + 1, end));
      index = end + 1;
    }
  };

  walk(message);
  return [...names, ...(message.match(/<\/?\w+>/g) ?? [])].sort();
}

function closingBrace(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1;
    if (text[index] === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return text.length;
}

const BASE_NAMESPACES = ['agent', 'common', 'ui'] as const;

const english = {
  agent: flatten(agent as Tree),
  common: flatten(common as Tree),
  pages: flatten(pages as Tree),
  ui: flatten(ui as Tree),
};

/**
 * Pages that back the super-admin console under `app/(protected)/admin`. Only
 * Genfeed operators see them, and they work in English, so the packs carry no
 * copy for them. Every other page is translated in full.
 */
const ENGLISH_ONLY_PAGES: ReadonlySet<string> = new Set([
  'adminAgents',
  'adminBots',
  'adminContent',
  'adminCreditHolds',
  'adminCustomers',
  'adminEconomics',
  'adminElements',
  'adminFlags',
  'adminFolders',
  'adminGenerations',
  'adminLearning',
  'adminModelDetail',
  'adminModelPricing',
  'adminOrganizationReleases',
  'adminOrganizations',
  'adminOverview',
  'adminPlatform',
  'adminTemplates',
  'adminTitles',
  'adminTrainings',
  'adminUsers',
  'adminVoices',
  'adminWorkflows',
  'agentFailures',
  'platformSettings',
  'systemEmailPerformance',
  'unitEconomics',
  'warmupAccounts',
]);

async function loadAllPages(locale: 'fr' | 'de' | 'es'): Promise<Tree> {
  const keys = Object.keys(PAGE_LOADERS_BY_LOCALE[locale]);
  const entries = await Promise.all(
    keys.map(
      async (pageKey) =>
        [pageKey, await loadLocalePage(locale, pageKey)] as const,
    ),
  );
  const result: Record<string, Tree> = {};
  for (const [pageKey, catalog] of entries) {
    if (catalog) {
      result[pageKey] = catalog as Tree;
    }
  }
  return result;
}

describe.each(['fr', 'de', 'es'] as const)('the %s pack', (locale) => {
  it('loads only the shared namespaces in the base pack and leaves page catalogs lazy', async () => {
    const pack = await loadLocalePack(locale);

    expect(Object.keys(pack ?? {}).sort()).toEqual(['agent', 'common', 'ui']);
    expect(pack).not.toHaveProperty('pages');
  });

  it.each(BASE_NAMESPACES)(
    'only translates %s keys English has',
    async (name) => {
      const pack = await loadLocalePack(locale);
      const translated = flatten((pack?.[name] ?? {}) as Tree);

      const unknown = Object.keys(translated).filter(
        (key) => !(key in english[name]),
      );

      expect(unknown).toEqual([]);
    },
  );

  it('only translates pages keys English has', async () => {
    const translated = flatten(await loadAllPages(locale));

    const unknown = Object.keys(translated).filter(
      (key) => !(key in english.pages),
    );

    expect(unknown).toEqual([]);
  });

  it.each(BASE_NAMESPACES)(
    'keeps every placeholder of the English %s message',
    async (name) => {
      const pack = await loadLocalePack(locale);
      const translated = flatten((pack?.[name] ?? {}) as Tree);

      const changed = Object.entries(translated)
        .filter(
          ([key, message]) =>
            placeholders(message).join() !==
            placeholders(english[name][key]).join(),
        )
        .map(([key]) => key);

      expect(changed).toEqual([]);
    },
  );

  it('keeps every placeholder of the English pages messages', async () => {
    const translated = flatten(await loadAllPages(locale));

    const changed = Object.entries(translated)
      .filter(
        ([key, message]) =>
          placeholders(message).join() !==
          placeholders(english.pages[key]).join(),
      )
      .map(([key]) => key);

    expect(changed).toEqual([]);
  });

  it.each(BASE_NAMESPACES)('translates the whole %s catalog', async (name) => {
    const pack = await loadLocalePack(locale);
    const translated = flatten((pack?.[name] ?? {}) as Tree);

    const missing = Object.keys(english[name]).filter(
      (key) => !(key in translated),
    );

    expect(missing).toEqual([]);
  });

  it('translates every key of every page outside the English-only admin console', async () => {
    const translated = flatten(await loadAllPages(locale));

    const missing = Object.keys(english.pages).filter(
      (key) =>
        !ENGLISH_ONLY_PAGES.has(key.split('.')[0]) && !(key in translated),
    );

    expect(missing).toEqual([]);
  });
});

describe('loadLocalePack & loadLocalePage', () => {
  it('has no pack for English, which is the source', async () => {
    expect(await loadLocalePack('en')).toBeNull();
    expect(await loadLocalePage('en', 'library')).toBeNull();
  });

  it('returns null for English-only admin pages', async () => {
    expect(await loadLocalePage('fr', 'adminFlags')).toBeNull();
  });

  it('loads a single translated page catalog on demand', async () => {
    const catalog = await loadLocalePage('fr', 'agentCampaigns');
    const contentQuota = catalog?.contentQuota as Record<string, string>;

    expect(contentQuota.contentQuota).toBe('Quota de contenu');
  });
});

describe('production vocabulary definitions', () => {
  it('matches the shared catalog, so Studio and MCP explain terms alike', () => {
    expect(ui.generationHarness.vocabulary.terms).toEqual(
      Object.fromEntries(
        PRODUCTION_VOCABULARY.map(({ definition, id }) => [id, definition]),
      ),
    );
  });
});
