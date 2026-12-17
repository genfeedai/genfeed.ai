import { CONTENT_LANGUAGES } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import { describe, expect, it } from 'vitest';

import {
  buildHeyGenVideoTranslationBody,
  encodeHeyGenTranslationRef,
  encodeHeyGenTranslationRequestRef,
  readHeyGenVideoTranslationId,
  resolveHeyGenStatusUrl,
} from './heygen-video-translation';

const videoStatusUrl = (id: string) => `https://video.test/${id}`;

describe('HeyGen Video Translation helper', () => {
  it('names the language the way HeyGen does', () => {
    expect(
      buildHeyGenVideoTranslationBody({
        language: 'es',
        requestId: 'output-1',
        videoUrl: ' https://cdn.test/source.mp4 ',
      }),
    ).toEqual({
      callback_id: 'output-1',
      output_languages: ['Spanish'],
      video: { type: 'url', url: 'https://cdn.test/source.mp4' },
    });
    expect(
      buildHeyGenVideoTranslationBody({
        language: 'zh',
        requestId: 'output-2',
        videoUrl: 'https://cdn.test/source.mp4',
      }).output_languages,
    ).toEqual(['Chinese (Mandarin, Simplified)']);
  });

  it('has a distinct name for every content language', () => {
    const names = CONTENT_LANGUAGES.map(
      (language) =>
        buildHeyGenVideoTranslationBody({
          language,
          requestId: 'output-1',
          videoUrl: 'https://cdn.test/source.mp4',
        }).output_languages[0],
    );
    expect(names.every(Boolean)).toBe(true);
    expect(new Set(names).size).toBe(CONTENT_LANGUAGES.length);
  });

  it('refuses a source that is not https', () => {
    expect(() =>
      buildHeyGenVideoTranslationBody({
        language: 'es',
        requestId: 'output-1',
        videoUrl: 'http://cdn.test/a.mp4',
      }),
    ).toThrow('https video URL');
  });

  it.each([
    [
      encodeHeyGenTranslationRef('t 1'),
      'https://api.heygen.com/v3/video-translations/t%201',
    ],
    ['vid_1', 'https://video.test/vid_1'],
  ])('knows where %s is read without a lookup', async (externalId, url) => {
    await expect(
      resolveHeyGenStatusUrl(externalId, videoStatusUrl, async () => {
        throw new Error('no lookup expected');
      }),
    ).resolves.toBe(url);
  });

  describe('a request whose answer was lost', () => {
    const LIST = 'https://api.heygen.com/v3/video-translations?limit=100';
    const ref = encodeHeyGenTranslationRequestRef('output-1');
    const other = { callback_id: 'output-9', id: 't9' };

    it('is found by its callback id, also on a later page', async () => {
      const pages: Record<string, unknown> = {
        [LIST]: { data: [other], has_more: true, next_token: 'n/2' },
        [`${LIST}&token=n%2F2`]: {
          data: [{ callback_id: 'output-1', id: 't1' }],
          has_more: false,
        },
      };

      await expect(
        resolveHeyGenStatusUrl(ref, videoStatusUrl, async (url) => pages[url]),
      ).resolves.toBe('https://api.heygen.com/v3/video-translations/t1');
    });

    it('is found however far down the list it is', async () => {
      const read = async (url: string) => {
        const page = Number(new URL(url).searchParams.get('token') ?? 1);
        return page === 6
          ? { data: [{ callback_id: 'output-1', id: 't1' }], has_more: false }
          : { data: [other], has_more: true, next_token: String(page + 1) };
      };

      await expect(
        resolveHeyGenStatusUrl(ref, videoStatusUrl, read),
      ).resolves.toBe('https://api.heygen.com/v3/video-translations/t1');
    });

    it.each([
      ['no job has its id', { data: [other, { id: 't8' }], has_more: false }],
      ['the answer is malformed', { error: 'x' }],
      // Never ends by itself, so this also proves the lookup stops.
      [
        'every page names the same next one',
        { data: [], has_more: true, next_token: 'n' },
      ],
    ])('has no url when %s', async (_label, page) => {
      await expect(
        resolveHeyGenStatusUrl(ref, videoStatusUrl, async () => page),
      ).resolves.toBeUndefined();
    });
  });

  it.each([
    [{ data: { video_translation_ids: ['t1'] } }, 't1'],
    [{ data: { video_translation_ids: [] } }, undefined],
    [{ data: { video_translation_ids: [' '] } }, undefined],
    [{ data: {} }, undefined],
    [null, undefined],
  ])('reads the id from %j', (payload, expected) => {
    expect(readHeyGenVideoTranslationId(payload)).toBe(expected);
  });
});
