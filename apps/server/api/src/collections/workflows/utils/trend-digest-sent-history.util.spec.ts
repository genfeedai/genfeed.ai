import {
  readSentDigestKeys,
  rememberSentDigestKeys,
} from '@api/collections/workflows/utils/trend-digest-sent-history.util';
import type { CacheService } from '@api/services/cache/cache.service';
import { describe, expect, it } from 'vitest';

const DAY_MS = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 11, 1);

function makeCache() {
  const store = new Map<string, unknown>();
  const cache = {
    generateKey: (namespace: string, ...parts: string[]) =>
      [namespace, ...parts].join(':'),
    get: async (key: string) => store.get(key) ?? null,
    set: async (key: string, value: unknown) => {
      store.set(key, value);
      return true;
    },
  };
  return cache as unknown as CacheService;
}

const clip = (id: number) => ({
  platform: 'tiktok',
  topic: `Clip ${id}`,
  type: 'video' as const,
  url: `https://tiktok.com/@a/video/${id}`,
  viralScore: 90,
});

describe('trend digest sent history', () => {
  it('starts empty for an org that never got a digest', async () => {
    expect((await readSentDigestKeys(makeCache(), 'org-1')).size).toBe(0);
  });

  it('remembers what a digest showed, per organization', async () => {
    const cache = makeCache();

    await rememberSentDigestKeys(cache, 'org-1', [clip(1)], START);
    await rememberSentDigestKeys(cache, 'org-1', [clip(2)], START + DAY_MS);

    expect([
      ...(await readSentDigestKeys(cache, 'org-1', START + DAY_MS)),
    ]).toEqual([
      'tiktok:https://tiktok.com/@a/video/1',
      'tiktok:https://tiktok.com/@a/video/2',
    ]);
    expect((await readSentDigestKeys(cache, 'org-2', START)).size).toBe(0);
  });

  it('lets a clip back in 14 days after it was shown, even if a later digest ran', async () => {
    const cache = makeCache();

    await rememberSentDigestKeys(cache, 'org-1', [clip(1)], START);
    await rememberSentDigestKeys(
      cache,
      'org-1',
      [clip(2)],
      START + 13 * DAY_MS,
    );

    expect([
      ...(await readSentDigestKeys(cache, 'org-1', START + 14 * DAY_MS)),
    ]).toEqual(['tiktok:https://tiktok.com/@a/video/2']);
  });

  it('keeps the keys another digest wrote after this one read the list', async () => {
    const cache = makeCache();

    await rememberSentDigestKeys(cache, 'org-1', [clip(1)], START);
    await rememberSentDigestKeys(cache, 'org-1', [clip(2)], START);

    expect((await readSentDigestKeys(cache, 'org-1', START)).size).toBe(2);
  });

  it('keeps only the newest 200 keys', async () => {
    const cache = makeCache();
    const shown = Array.from({ length: 205 }, (_, index) => clip(index));

    await rememberSentDigestKeys(cache, 'org-1', shown, START);

    const keys = [...(await readSentDigestKeys(cache, 'org-1', START))];
    expect(keys).toHaveLength(200);
    expect(keys[0]).toBe('tiktok:https://tiktok.com/@a/video/5');
  });
});
