import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isTiktokProfilePath,
  readTiktokProfileTiles,
} from '~platforms/outlier/tiktok-profile';

describe('isTiktokProfilePath', () => {
  it.each([
    ['/@creator', true],
    ['/@some.creator_1/', true],
    ['/@creator/video/7714103616696667423', false],
    ['/foryou', false],
    ['/', false],
  ])('%s -> %s', (path, expected) => {
    expect(isTiktokProfilePath(path)).toBe(expected);
  });
});

function loadFixture(): void {
  document.body.innerHTML = readFileSync(
    resolve(process.cwd(), 'tests/fixtures/outlier/tiktok-profile.html'),
    'utf8',
  );
}

describe('readTiktokProfileTiles', () => {
  it('reads each tile with its creator and views, and skips a count that does not parse', () => {
    loadFixture();

    const tiles = readTiktokProfileTiles(document);

    expect(tiles.map(({ handle, views }) => [handle, views])).toEqual([
      ['creator', 201_400],
      ['creator', 1_300_000],
      ['someone.else', 873],
    ]);
  });

  it('mounts the badge on the tile', () => {
    loadFixture();

    const [first] = readTiktokProfileTiles(document);

    expect(first).toMatchObject({
      externalIdentity: '7714103616696667423',
      url: 'https://www.tiktok.com/@creator/video/7714103616696667423',
    });
    expect(first.mount.getAttribute('data-e2e')).toBe('user-post-item');
  });
});
