import {
  cleanYouTubeLinksInText,
  cleanYouTubeUrl,
  getYouTubeVideoId,
  isYouTubeUrl,
} from '@helpers/utm/youtube-url.helper';
import { describe, expect, it } from 'vitest';

const CANONICAL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

describe('cleanYouTubeUrl', () => {
  it.each([
    `${CANONICAL}&utm_source=x&utm_medium=social`,
    'https://youtube.com/watch?utm_source=x&v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?si=abc&utm_campaign=launch',
    'http://m.youtube.com/watch?v=dQw4w9WgXcQ&feature=share',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ?UTM_Source=x',
    'https://www.youtube.com/live/dQw4w9WgXcQ',
    'youtu.be/dQw4w9WgXcQ?utm_source=x',
    `${CANONICAL}&amp;utm_source=x`,
    CANONICAL,
  ])('turns %s into the canonical video URL', (url) => {
    expect(cleanYouTubeUrl(url)).toBe(CANONICAL);
  });

  it('keeps the start time and the playlist of a video', () => {
    expect(
      cleanYouTubeUrl(
        'https://youtu.be/dQw4w9WgXcQ?t=42&list=PL123&utm_source=x',
      ),
    ).toBe(`${CANONICAL}&t=42&list=PL123`);
  });

  it('strips tracking from a channel, playlist or embed and keeps its path', () => {
    expect(
      cleanYouTubeUrl('https://www.youtube.com/@genfeed?utm_source=x'),
    ).toBe('https://www.youtube.com/@genfeed');
    expect(
      cleanYouTubeUrl(
        'https://www.youtube.com/playlist?list=PL123&utm_medium=social',
      ),
    ).toBe('https://www.youtube.com/playlist?list=PL123');
    expect(
      cleanYouTubeUrl('https://www.youtube.com/embed/dQw4w9WgXcQ?utm_source=x'),
    ).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ');
  });

  it.each([
    'https://example.com/?utm_source=x',
    'https://notyoutube.com/watch?v=dQw4w9WgXcQ&utm_source=x',
    'https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ&utm_source=x',
    'https://www.youtube.com/@genfeed',
    'not a url',
  ])('leaves %s as written', (url) => {
    expect(cleanYouTubeUrl(url)).toBe(url);
  });
});

describe('cleanYouTubeLinksInText', () => {
  it('cleans every YouTube link and nothing else', () => {
    expect(
      cleanYouTubeLinksInText(
        'Watch https://youtu.be/dQw4w9WgXcQ?utm_source=x. Docs: https://example.com/?utm_source=x, or youtube.com/watch?v=dQw4w9WgXcQ&utm_medium=social!',
      ),
    ).toBe(
      `Watch ${CANONICAL}. Docs: https://example.com/?utm_source=x, or ${CANONICAL}!`,
    );
  });

  it('keeps Markdown, HTML and JSON around a link intact', () => {
    const dirty = 'https://youtu.be/dQw4w9WgXcQ?utm_source=x';
    expect(cleanYouTubeLinksInText(`**[Watch](${dirty})**`)).toBe(
      `**[Watch](${CANONICAL})**`,
    );
    expect(
      cleanYouTubeLinksInText(
        `<a href="${CANONICAL}&amp;t=4&amp;utm_source=x">Watch</a>`,
      ),
    ).toBe(`<a href="${CANONICAL}&amp;t=4">Watch</a>`);
    expect(cleanYouTubeLinksInText(`{"text":"${dirty}\\nNext"}`)).toBe(
      `{"text":"${CANONICAL}\\nNext"}`,
    );
  });

  it('does not touch a YouTube URL carried inside another URL', () => {
    const text =
      'https://example.com/go?to=https://youtu.be/dQw4w9WgXcQ&utm_source=x';
    expect(cleanYouTubeLinksInText(text)).toBe(text);
  });
});

describe('YouTube URL detection', () => {
  it('reads the video id only from video URLs', () => {
    expect(getYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ')).toBe(
      'dQw4w9WgXcQ',
    );
    expect(getYouTubeVideoId('https://www.youtube.com/@genfeed')).toBeNull();
    expect(getYouTubeVideoId('https://example.com/dQw4w9WgXcQ')).toBeNull();
  });

  it('matches YouTube hosts exactly', () => {
    expect(isYouTubeUrl('https://music.youtube.com/watch?v=1')).toBe(true);
    expect(isYouTubeUrl('https://notyoutube.com/watch?v=1')).toBe(false);
  });
});
