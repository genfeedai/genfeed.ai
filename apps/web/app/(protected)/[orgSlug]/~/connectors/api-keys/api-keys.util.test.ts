import { describe, expect, it } from 'vitest';
import {
  API_KEY_PRESETS,
  formatApiKeyTail,
  getApiKeyStaleReason,
  getApiKeyStatus,
  matchApiKeyPreset,
} from './api-keys.util';

const NOW = new Date('2026-11-30T12:00:00Z').getTime();
const daysAgo = (days: number) =>
  new Date(NOW - days * 86_400_000).toISOString();
const daysAhead = (days: number) =>
  new Date(NOW + days * 86_400_000).toISOString();

describe('formatApiKeyTail', () => {
  it('shows only the last 4 characters', () => {
    expect(formatApiKeyTail('x9Lm')).toBe('gf_••••x9Lm');
  });

  it.each([null, undefined, ''])(
    'shows dots only for a key made before the last 4 were kept (%s)',
    (value) => {
      expect(formatApiKeyTail(value)).toBe('gf_••••••••');
    },
  );
});

describe('getApiKeyStatus', () => {
  it.each([
    [null, 'active'],
    [daysAhead(60), 'active'],
    [daysAhead(9), 'expiring'],
    [daysAgo(1), 'expired'],
  ] as const)('reads an expiry of %s as %s', (expiresAt, expected) => {
    expect(getApiKeyStatus({ expiresAt }, NOW)).toBe(expected);
  });
});

describe('getApiKeyStaleReason', () => {
  const base = {
    createdAt: daysAgo(5),
    expiresAt: null,
    lastUsedAt: daysAgo(1),
  };

  it('leaves a key in use alone', () => {
    expect(getApiKeyStaleReason(base, NOW)).toBeNull();
  });

  it('flags an expired key first, even when it was used lately', () => {
    expect(
      getApiKeyStaleReason({ ...base, expiresAt: daysAgo(31) }, NOW),
    ).toEqual({ expiresAt: daysAgo(31), kind: 'expired' });
  });

  it('flags a key never used for more than 30 days since it was made', () => {
    expect(
      getApiKeyStaleReason(
        { ...base, createdAt: daysAgo(95), lastUsedAt: null },
        NOW,
      ),
    ).toEqual({ days: 95, kind: 'neverUsed' });
    expect(
      getApiKeyStaleReason(
        { ...base, createdAt: daysAgo(10), lastUsedAt: null },
        NOW,
      ),
    ).toBeNull();
  });

  it('flags a key idle for more than 30 days', () => {
    expect(
      getApiKeyStaleReason({ ...base, lastUsedAt: daysAgo(62) }, NOW),
    ).toEqual({ days: 62, kind: 'idle' });
  });
});

describe('matchApiKeyPreset', () => {
  it('names the preset a set of levels equals', () => {
    expect(matchApiKeyPreset(API_KEY_PRESETS[1].levels)).toBe('content');
  });

  it('matches none once one resource differs', () => {
    expect(
      matchApiKeyPreset({ ...API_KEY_PRESETS[1].levels, videos: 'none' }),
    ).toBeUndefined();
  });
});
