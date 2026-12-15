import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHRISTMAS_FILM } from '@genfeedai/contracts/constants/event-pages.constant';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { importGiftContent } from '../../scripts/import-gift-content';
import {
  christmasBaseline,
  christmasDefines,
  parseChristmasContent,
} from './christmas-content';

const sample = CHRISTMAS_FILM.sampleUrl;
const original = christmasBaseline(sample);
const christmas = JSON.stringify(original);
const gifts = JSON.stringify({ version: 1, occasions: [] });
const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const source = {
  repository: 'fixture',
  commit: 'a'.repeat(40),
  token: 'test',
  digest: `v1:${hash(gifts)}:${hash(christmas)}`,
};
const request = (second = christmas) =>
  vi.fn(
    async (url: string | URL | Request) =>
      new Response(String(url).includes('/gifts.json?') ? gifts : second),
  );
const dirs: string[] = [];
function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'display-import-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe('Christmas display cutover', () => {
  it('keeps the existing build when the file is absent and refuses a damaged local copy', () => {
    const dir = scratch();
    expect(christmasDefines(dir, sample)).toBeUndefined();
    mkdirSync(join(dir, 'content'));
    writeFileSync(join(dir, 'content', 'christmas.json'), '{bad input');
    expect(() => christmasDefines(dir, sample)).toThrow(
      /^Christmas display content does not match this build$/,
    );
  });
  it('pins both files at the same commit, then exposes only their build sections', async () => {
    const dir = scratch();
    const fetcher = request();
    await importGiftContent(dir, source, fetcher);
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual(
      ['gifts', 'christmas'].map(
        (name) =>
          `https://api.github.com/repos/genfeedai/fixture/contents/dist/${name}.json?ref=${source.commit}`,
      ),
    );
    expect(readFileSync(join(dir, 'content', 'gifts.json'), 'utf8')).toBe(
      gifts,
    );
    const defines = christmasDefines(dir, sample);
    if (!defines) throw new Error('Missing build sections');
    for (const locale of ['en', 'de', 'fr', 'es'] as const) {
      const { film, recipients, photos, ogLocale } = original.locales[locale];
      expect(JSON.parse(defines.__CHRISTMAS_FILM_TEXT__)[locale]).toEqual({
        film,
        recipients,
      });
      expect(JSON.parse(defines.__CHRISTMAS_PHOTOS__)[locale]).toEqual(photos);
      expect(JSON.parse(defines.__CHRISTMAS_OG_LOCALES__)[locale]).toBe(
        ogLocale,
      );
    }
    expect(JSON.parse(defines.__CHRISTMAS_DIRECTORY__)).toEqual(
      original.directoryTitles,
    );
    expect(JSON.parse(defines.__CHRISTMAS_MEDIA__)).toEqual(original.media);
  });
  it('rejects drift and extra fields at any level without echoing copy', () => {
    for (const change of [
      { version: 2 },
      { slug: 'other' },
      { draft: true },
      { locales: { ...original.locales, fr: undefined } },
      {
        media: {
          ...original.media,
          sampleUrl: 'https://example.org/unapproved',
        },
      },
      { media: { ...original.media, clips: ['../file'] } },
      {
        directoryTitles: {
          ...original.directoryTitles,
          '/christmas/start': 'private',
        },
      },
    ])
      expect(() =>
        parseChristmasContent(
          JSON.stringify({ ...original, ...change }),
          sample,
        ),
      ).toThrow(/^Christmas display content does not match this build$/);
    const en = original.locales.en;
    for (const change of [
      { film: { ...en.film, deadline: 'stale' } },
      { film: { ...en.film, start: undefined } },
      { film: { ...en.film, extra: 'draft' } },
      {
        photos: {
          ...en.photos,
          checkout: { ...en.photos.checkout, pay: 'changed' },
        },
      },
      { recipients: { ...en.recipients, partner: { title: 'changed' } } },
      { ogLocale: 'other' },
    ])
      expect(() =>
        parseChristmasContent(
          JSON.stringify({
            ...original,
            locales: { ...original.locales, en: { ...en, ...change } },
          }),
          sample,
        ),
      ).toThrow(/^Christmas display content does not match this build$/);
  });
  it('does not publish either file if the second hash or content fails', async () => {
    const dir = scratch();
    const invalid = '{"version":1}';
    await expect(
      importGiftContent(dir, source, request(invalid)),
    ).rejects.toThrow('digest mismatch');
    await expect(
      importGiftContent(
        dir,
        { ...source, digest: `v1:${hash(gifts)}:${hash(invalid)}` },
        request(invalid),
      ),
    ).rejects.toThrow('does not match');
    expect(readdirSync(dir)).toEqual([]);
  });
  it('preserves a concurrent file and cleans up the first link on a collision', async () => {
    const dir = scratch();
    const content = join(dir, 'content');
    mkdirSync(content);
    writeFileSync(join(content, 'christmas.json'), 'existing');
    await expect(importGiftContent(dir, source, request())).rejects.toThrow();
    expect(readdirSync(content)).toEqual(['christmas.json']);
    expect(readFileSync(join(content, 'christmas.json'), 'utf8')).toBe(
      'existing',
    );
  });
});
