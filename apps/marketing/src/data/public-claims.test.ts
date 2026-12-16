import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { competitors } from './competitors.data';

const WEBSITE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const COPY_DIRS = ['app', 'src/components', 'src/data', 'src/i18n'];

/** Absolute promises the product does not keep, with the reason each is out. */
const UNSUPPORTED_CLAIMS: ReadonlyArray<{ claim: RegExp; reason: string }> = [
  {
    claim: /nothing (is )?(posts|publishes|published) (without|until|before)/i,
    reason: 'a connected agent can publish after confirming in chat',
  },
  {
    claim: /nothing goes to [^.]{1,30} without your approval/i,
    reason: 'a connected agent can publish after confirming in chat',
  },
  {
    claim: /no autonomous-publishing mode/i,
    reason: 'auto-publish is a setting people can switch on',
  },
  {
    claim: /pay when you publish/i,
    reason: 'generation needs a first payment too',
  },
  {
    claim: /\bROI tracking\b/i,
    reason: 'Genfeed links results to posts and does not track revenue',
  },
  {
    claim: /tracks revenue/i,
    reason: 'Genfeed links results to posts and does not track revenue',
  },
  {
    claim: /to every platform|publish (it )?everywhere/i,
    reason: 'posts go to the channels a brand connects',
  },
  {
    claim: /better output/i,
    reason: 'no valid blind comparison supports it',
  },
  {
    claim: /seats start on Scale/i,
    reason: 'Team is the first plan with shared seats',
  },
];

function listCopyFiles(directory: string): string[] {
  return readdirSync(join(WEBSITE_DIR, directory), {
    recursive: true,
    withFileTypes: true,
  })
    .filter(
      (entry) =>
        entry.isFile() &&
        /\.tsx?$/.test(entry.name) &&
        !/\.(test|spec)\.tsx?$/.test(entry.name),
    )
    .map((entry) => join(entry.parentPath, entry.name));
}

describe('public claims', () => {
  // Formatting wraps JSX text, so a claim can span lines in the source.
  const files = COPY_DIRS.flatMap(listCopyFiles).map((path) => ({
    copy: readFileSync(path, 'utf8').replace(/\s+/g, ' '),
    path: path.slice(WEBSITE_DIR.length + 1),
  }));

  it.each(UNSUPPORTED_CLAIMS)('never says $claim: $reason', ({ claim }) => {
    expect(files.length).toBeGreaterThan(100);
    expect(
      files.filter(({ copy }) => claim.test(copy)).map(({ path }) => path),
    ).toEqual([]);
  });
});

/** Tools whose limits and prices we have not confirmed on their own site. */
const UNCHECKED_TOOLS = [
  'runway',
  'jasper',
  'descript',
  'synthesia',
  'heygen',
  'pictory',
  'invideo',
  'lumen5',
  'higgsfield',
  'argil',
  'arcads',
];

describe('comparisons with tools we have not checked', () => {
  it.each(UNCHECKED_TOOLS)(
    'states no missing feature or price for %s',
    (slug) => {
      const tool = competitors.find((competitor) => competitor.slug === slug);

      expect(tool).toBeDefined();
      expect(
        tool?.comparisonTable
          .filter(
            ({ competitor }) =>
              competitor === false || /\$\d/.test(String(competitor)),
          )
          .map(({ feature }) => feature),
      ).toEqual([]);
      expect(tool?.pricing).not.toMatch(/\$\d/);
    },
  );
});
