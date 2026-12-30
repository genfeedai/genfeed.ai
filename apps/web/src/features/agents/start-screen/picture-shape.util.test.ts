// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withPictureShapes } from './picture-shape.util';

/** Loads `WxH` file names at that size, fails `broken` and never ends `slow`. */
class FakeImage {
  naturalHeight = 0;
  naturalWidth = 0;
  onerror: (() => void) | null = null;
  onload: (() => void) | null = null;

  set src(url: string) {
    const size = /(\d+)x(\d+)/.exec(url);
    if (size) {
      this.naturalWidth = Number(size[1]);
      this.naturalHeight = Number(size[2]);
      queueMicrotask(() => this.onload?.());
    } else if (url.includes('broken')) {
      queueMicrotask(() => this.onerror?.());
    }
  }
}

describe('withPictureShapes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('Image', FakeImage);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reads missing shapes and leaves out what cannot be shown', async () => {
    const shaped = withPictureShapes([
      { aspectRatio: '16 / 9', pictureUrl: 'https://cdn.test/broken-known' },
      { pictureUrl: 'https://cdn.test/576x1024.jpg' },
      { pictureUrl: 'https://cdn.test/broken.jpg' },
      { pictureUrl: 'https://cdn.test/slow.jpg' },
    ]);
    await vi.runAllTimersAsync();

    expect((await shaped).map(({ aspectRatio }) => aspectRatio)).toEqual([
      '16 / 9',
      '576 / 1024',
    ]);
  });
});
