import {
  readSentDigestKeys,
  rememberSentDigestKeys,
} from '@api/collections/workflows/utils/trend-digest-sent-history.util';
import type { CacheService } from '@api/services/cache/cache.service';
import { describe, expect, it } from 'vitest';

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

    await rememberSentDigestKeys(cache, 'org-1', new Set(), [clip(1)]);
    await rememberSentDigestKeys(
      cache,
      'org-1',
      await readSentDigestKeys(cache, 'org-1'),
      [clip(2)],
    );

    expect([...(await readSentDigestKeys(cache, 'org-1'))]).toEqual([
      'tiktok:https://tiktok.com/@a/video/1',
      'tiktok:https://tiktok.com/@a/video/2',
    ]);
    expect((await readSentDigestKeys(cache, 'org-2')).size).toBe(0);
  });

  it('keeps only the newest 200 keys', async () => {
    const cache = makeCache();
    const shown = Array.from({ length: 205 }, (_, index) => clip(index));

    await rememberSentDigestKeys(cache, 'org-1', new Set(), shown);

    const keys = [...(await readSentDigestKeys(cache, 'org-1'))];
    expect(keys).toHaveLength(200);
    expect(keys[0]).toBe('tiktok:https://tiktok.com/@a/video/5');
  });
});
