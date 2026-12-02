import { describe, expect, it } from 'vitest';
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

function placeholders(message: string): string[] {
  return (message.match(/\{\w+\}/g) ?? []).sort();
}

const english = flatten(common as Tree);

describe.each(['fr', 'de', 'es'] as const)('the %s pack', (locale) => {
  it('only translates keys English has', async () => {
    const pack = await loadLocalePack(locale);
    const translated = flatten((pack?.common ?? {}) as Tree);

    const unknown = Object.keys(translated).filter((key) => !(key in english));

    expect(unknown).toEqual([]);
  });

  it('keeps every placeholder of the English message', async () => {
    const pack = await loadLocalePack(locale);
    const translated = flatten((pack?.common ?? {}) as Tree);

    const changed = Object.entries(translated)
      .filter(
        ([key, message]) =>
          placeholders(message).join() !== placeholders(english[key]).join(),
      )
      .map(([key]) => key);

    expect(changed).toEqual([]);
  });

  it('translates the whole personal settings page and the menu', async () => {
    const pack = await loadLocalePack(locale);
    const translated = flatten((pack?.common ?? {}) as Tree);

    const missing = Object.keys(english).filter(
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
