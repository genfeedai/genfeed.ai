import { CONTENT_LANGUAGES } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import { describe, expect, it } from 'vitest';

import {
  buildHeyGenVideoTranslationBody,
  encodeHeyGenTranslationRef,
  heyGenTranslationStatusUrl,
  readHeyGenVideoTranslationId,
} from './heygen-video-translation';

describe('HeyGen Video Translation helper', () => {
  it('names the language the way HeyGen does', () => {
    expect(
      buildHeyGenVideoTranslationBody({
        language: 'es',
        videoUrl: ' https://cdn.test/source.mp4 ',
      }),
    ).toEqual({
      output_languages: ['Spanish'],
      video: { type: 'url', url: 'https://cdn.test/source.mp4' },
    });
  });

  it('has a distinct name for every content language', () => {
    const names = CONTENT_LANGUAGES.map(
      (language) =>
        buildHeyGenVideoTranslationBody({
          language,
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
        videoUrl: 'http://cdn.test/a.mp4',
      }),
    ).toThrow('https video URL');
  });

  it('reads only a translation from the translation endpoint', () => {
    expect(heyGenTranslationStatusUrl(encodeHeyGenTranslationRef('t 1'))).toBe(
      'https://api.heygen.com/v3/video-translations/t%201',
    );
    expect(heyGenTranslationStatusUrl('vid_1')).toBeUndefined();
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
