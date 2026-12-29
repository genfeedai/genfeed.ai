import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { STUDIO_SYSTEM_PRESET_DATA } from '@genfeedai/contracts/constants/generated/preset-catalog';
import { expect, it } from 'vitest';

const root = join(__dirname, '../..');
const folder = join(root, 'assets/images/presets');
const files = readdirSync(folder);

it('ships a cover for every image and video preset the app lists', () => {
  const listed = STUDIO_SYSTEM_PRESET_DATA.filter(
    ({ type }) => type === 'image' || type === 'video',
  ).map(({ key }) => `${key}.webp`);
  expect(listed.filter((file) => !files.includes(file))).toEqual([]);
});

it('keeps every shipped cover small and in use', () => {
  const source = readFileSync(join(root, 'constants/preset-covers.ts'), 'utf8');
  for (const file of files) {
    expect(statSync(join(folder, file)).size, file).toBeLessThan(80_000);
    expect(source).toContain(`presets/${file}'`);
  }
});
