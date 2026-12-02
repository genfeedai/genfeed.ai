import { describe, expect, it } from 'vitest';
import agent from '../messages/en/agent.json';
import common from '../messages/en/common.json';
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

/** `{name}` slots, not the one-word branches of an ICU plural or select. */
function placeholders(message: string): string[] {
  return (
    message.match(/(?<!\b(?:zero|one|two|few|many|other|=\d+) )\{\w+\}/g) ?? []
  ).sort();
}

const NAMESPACES = ['common', 'agent'] as const;

const english: Record<(typeof NAMESPACES)[number], Record<string, string>> = {
  agent: flatten(agent as Tree),
  common: flatten(common as Tree),
};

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

  it('translates the whole agent catalog', async () => {
    const pack = await loadLocalePack(locale);
    const translated = flatten((pack?.agent ?? {}) as Tree);

    const missing = Object.keys(english.agent).filter(
      (key) => !(key in translated),
    );

    expect(missing).toEqual([]);
  });

  it('translates the whole personal settings page and the menu', async () => {
    const pack = await loadLocalePack(locale);
    const translated = flatten((pack?.common ?? {}) as Tree);

    const missing = Object.keys(english.common).filter(
      (key) =>
        (key.startsWith('settings.profile.') ||
          key.startsWith('settings.menu.') ||
          key.startsWith('sidebar.')) &&
        !(key in translated),
    );

    expect(missing).toEqual([]);
  });
});

describe('loadLocalePack', () => {
  it('has no pack for English, which is the source', async () => {
    expect(await loadLocalePack('en')).toBeNull();
  });
});
