import { describe, expect, it } from 'vitest';
import agent from '../messages/en/agent.json';
import common from '../messages/en/common.json';
import pages from '../messages/en/pages';
import ui from '../messages/en/ui.json';
import { loadLocalePack } from './locale-packs';

type Tree = { readonly [key: string]: Tree | string };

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

const NAMESPACES = ['common', 'agent', 'pages', 'ui'] as const;

const english: Record<(typeof NAMESPACES)[number], Record<string, string>> = {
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

describe.each(['fr', 'de', 'es'] as const)('the %s pack', (locale) => {
  it.each(NAMESPACES)('only translates %s keys English has', async (name) => {
    const pack = await loadLocalePack(locale);
    const translated = flatten((pack?.[name] ?? {}) as Tree);

    const unknown = Object.keys(translated).filter(
      (key) => !(key in english[name]),
    );

    expect(unknown).toEqual([]);
  });

  it.each(NAMESPACES)(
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

  it.each(['agent', 'common', 'ui'] as const)(
    'translates the whole %s catalog',
    async (name) => {
      const pack = await loadLocalePack(locale);
      const translated = flatten((pack?.[name] ?? {}) as Tree);

      const missing = Object.keys(english[name]).filter(
        (key) => !(key in translated),
      );

      expect(missing).toEqual([]);
    },
  );

  it('translates every key of every page outside the English-only admin console', async () => {
    const pack = await loadLocalePack(locale);
    const translated = flatten((pack?.pages ?? {}) as Tree);

    const missing = Object.keys(english.pages).filter(
      (key) =>
        !ENGLISH_ONLY_PAGES.has(key.split('.')[0]) && !(key in translated),
    );

    expect(missing).toEqual([]);
  });
});

describe('loadLocalePack', () => {
  it('has no pack for English, which is the source', async () => {
    expect(await loadLocalePack('en')).toBeNull();
  });
});
