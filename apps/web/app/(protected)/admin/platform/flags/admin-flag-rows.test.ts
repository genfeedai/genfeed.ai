import {
  DEFAULT_PLATFORM_FLAGS,
  PLATFORM_FLAG_KEYS,
  PLATFORM_RELEASE_FLAG_KEYS,
  type PlatformFlagKey,
} from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';
import {
  accessChoicesOf,
  accessOf,
  buildAdminFlagRows,
  flagsForAccess,
  releaseItemIdOf,
  seenByAccessOf,
} from './admin-flag-rows';

const ROWS = buildAdminFlagRows();

function rowFor(key: PlatformFlagKey) {
  const row = ROWS.find((candidate) => candidate.flagKey === key);
  if (!row) throw new Error(`no row for ${key}`);
  return row;
}

describe('buildAdminFlagRows', () => {
  it('puts every flag on exactly one row', () => {
    const keys = ROWS.flatMap((row) => [row.enabledKey, row.releaseKey]).filter(
      (key): key is PlatformFlagKey => key !== undefined,
    );

    expect([...keys].sort()).toEqual([...PLATFORM_FLAG_KEYS].sort());
  });

  it('shares a row between a module and its release switch', () => {
    expect(rowFor('turbo')).toMatchObject({
      enabledKey: 'turbo',
      releaseKey: 'release_turbo',
    });
    expect(ROWS.some((row) => row.flagKey === 'release_turbo')).toBe(false);
  });

  it('indents the features nested in a module right after it', () => {
    const turboAt = ROWS.indexOf(rowFor('turbo'));

    expect(ROWS[turboAt + 1]).toMatchObject({
      depth: 1,
      enabledKey: 'turbo_ideas',
    });
    expect(ROWS[turboAt + 1].releaseKey).toBeUndefined();
  });

  it('lists release items without a module under the module they live in', () => {
    const analyticsAt = ROWS.indexOf(rowFor('analytics'));
    const afterAnalytics = ROWS.slice(analyticsAt + 1, analyticsAt + 8);

    expect(afterAnalytics.map((row) => row.flagKey)).toEqual([
      'release_analytics_brands',
      'release_analytics_streaks',
      'release_analytics_insights',
      'release_analytics_hooks',
      'release_analytics_outliers',
      'release_analytics_breakouts',
      'release_analytics_performance_lab',
    ]);
    expect(afterAnalytics.every((row) => row.enabledKey === undefined)).toBe(
      true,
    );
    expect(ROWS[ROWS.indexOf(rowFor('publishing')) + 1]).toMatchObject({
      depth: 1,
      flagKey: 'release_campaigns',
    });
  });

  it('gives a release item a row of its own', () => {
    for (const key of PLATFORM_RELEASE_FLAG_KEYS) {
      expect(ROWS.some((row) => row.releaseKey === key)).toBe(true);
    }
  });
});

describe('accessOf and flagsForAccess', () => {
  const flags = { ...DEFAULT_PLATFORM_FLAGS };

  it.each([
    ['turbo', {}, 'preview'],
    ['turbo', { release_turbo: true }, 'released'],
    ['turbo', { turbo: false, release_turbo: true }, 'off'],
    ['studio', {}, 'released'],
    ['studio', { studio: false }, 'off'],
    ['release_campaigns', {}, 'preview'],
    ['release_campaigns', { release_campaigns: true }, 'released'],
  ] as const)('reads %s with %j as %s', (key, stored, expected) => {
    expect(accessOf(rowFor(key), { ...flags, ...stored })).toBe(expected);
  });

  it.each([
    ['turbo', 'released', { turbo: true, release_turbo: true }],
    ['turbo', 'preview', { turbo: true, release_turbo: false }],
    ['turbo', 'off', { turbo: false }],
    ['studio', 'off', { studio: false }],
    ['studio', 'released', { studio: true }],
    ['release_campaigns', 'released', { release_campaigns: true }],
    ['release_campaigns', 'preview', { release_campaigns: false }],
  ] as const)('writes %s as %s with %j', (key, access, expected) => {
    expect(flagsForAccess(rowFor(key), access)).toEqual(expected);
  });

  it('offers only the choices a row can take', () => {
    expect(accessChoicesOf(rowFor('turbo'))).toEqual([
      'off',
      'preview',
      'released',
    ]);
    expect(accessChoicesOf(rowFor('studio'))).toEqual(['off', 'released']);
    expect(accessChoicesOf(rowFor('release_campaigns'))).toEqual([
      'preview',
      'released',
    ]);
  });

  it('reads a nested flag as off for organizations while its parent is off', () => {
    const stored = { ...flags, library: false, library_canvas: true };
    const effective = { ...stored, library_canvas: false };

    expect(accessOf(rowFor('library_canvas'), stored)).toBe('released');
    expect(seenByAccessOf(rowFor('library_canvas'), stored, effective)).toBe(
      'off',
    );
  });

  it('names the release item behind a row', () => {
    expect(releaseItemIdOf(rowFor('turbo'))).toBe('turbo');
    expect(releaseItemIdOf(rowFor('studio'))).toBeNull();
  });
});
