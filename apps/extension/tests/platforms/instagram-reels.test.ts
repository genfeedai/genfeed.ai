import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isInstagramReelsPath,
  readInstagramReelTiles,
} from '~platforms/outlier/instagram-reels';

describe('isInstagramReelsPath', () => {
  it.each([
    ['/creator/reels/', true],
    ['/some.creator_1/reels', true],
    ['/creator/', false],
    ['/creator/reel/AbC123/', false],
    ['/reels/', false],
    ['/explore/reels/', false],
    ['/', false],
  ])('%s -> %s', (path, expected) => {
    expect(isInstagramReelsPath(path)).toBe(expected);
  });
});

function loadFixture(): void {
  document.body.innerHTML = readFileSync(
    resolve(process.cwd(), 'tests/fixtures/outlier/instagram-reels-tab.html'),
    'utf8',
  );
}

describe('readInstagramReelTiles', () => {
  it('reads the visible view count, not the hidden likes and comments', () => {
    loadFixture();

    const tiles = readInstagramReelTiles(document);

    expect(tiles.map(({ handle, views }) => [handle, views])).toEqual([
      ['creator', 16_900_000],
      ['creator', 812_000],
      ['someone.else', 2_400_000],
    ]);
  });

  it('mounts the badge on the reel link', () => {
    loadFixture();

    const [first] = readInstagramReelTiles(document);

    expect(first).toMatchObject({
      externalIdentity: 'AbC123_x-9',
      url: 'https://www.instagram.com/reel/AbC123_x-9/',
    });
    expect(first.mount.tagName).toBe('A');
    expect(first.mount.getAttribute('href')).toBe('/creator/reel/AbC123_x-9/');
  });
});
