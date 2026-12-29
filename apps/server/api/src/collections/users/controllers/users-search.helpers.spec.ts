import {
  buildUserOrderBy,
  buildUserSearchWhere,
  buildUserStandingWhere,
} from '@api/collections/users/controllers/users-search.helpers';
import { describe, expect, it } from 'vitest';

describe('buildUserSearchWhere', () => {
  it.each([undefined, '', '   '])('adds no constraint for %j', (search) => {
    expect(buildUserSearchWhere(search)).toEqual({});
  });

  it('matches email, names and handle case-insensitively on the trimmed term', () => {
    const contains = { contains: 'ada', mode: 'insensitive' };

    expect(buildUserSearchWhere('  ada ')).toEqual({
      OR: [
        { email: contains },
        { firstName: contains },
        { lastName: contains },
        { name: contains },
        { handle: contains },
      ],
    });
  });
});

describe('buildUserOrderBy', () => {
  it.each([undefined, '', 'password: 1', 'handle: -1', 'email'])(
    'falls back to newest first for %j',
    (sort) => {
      expect(buildUserOrderBy(sort)).toEqual([
        { createdAt: 'desc' },
        { id: 'desc' },
      ]);
    },
  );

  it.each([
    [
      'email: 1',
      [
        { email: { nulls: 'last', sort: 'asc' } },
        { createdAt: 'desc' },
        { id: 'desc' },
      ],
    ],
    [
      'lastActiveAt: -1',
      [
        { lastActiveAt: { nulls: 'last', sort: 'desc' } },
        { createdAt: 'desc' },
        { id: 'desc' },
      ],
    ],
    [
      'name: 1',
      [
        { name: { nulls: 'last', sort: 'asc' } },
        { firstName: { nulls: 'last', sort: 'asc' } },
        { lastName: { nulls: 'last', sort: 'asc' } },
        { createdAt: 'desc' },
        { id: 'desc' },
      ],
    ],
    ['createdAt: 1', [{ createdAt: 'asc' }, { id: 'desc' }]],
    [
      'email: -1, password: 1',
      [
        { email: { nulls: 'last', sort: 'desc' } },
        { createdAt: 'desc' },
        { id: 'desc' },
      ],
    ],
  ])('orders by %j with stable tiebreakers', (sort, expected) => {
    expect(buildUserOrderBy(sort)).toEqual(expected);
  });
});

describe('buildUserStandingWhere', () => {
  const now = new Date('2026-12-03T12:00:00.000Z');
  const past = new Date('2026-12-01T00:00:00.000Z');
  const future = new Date('2026-12-10T00:00:00.000Z');

  interface Row {
    banExpires: Date | null;
    banned: boolean;
    unsubscribed: boolean;
  }

  /** Evaluates only the filter keys the helper emits; anything else fails loudly. */
  function matches(where: Record<string, unknown>, row: Row): boolean {
    return Object.entries(where).every(([key, value]) => {
      const condition = value as Record<string, unknown> & unknown[];
      switch (key) {
        case 'AND':
          return condition.every((part) =>
            matches(part as Record<string, unknown>, row),
          );
        case 'OR':
          return condition.some((part) =>
            matches(part as Record<string, unknown>, row),
          );
        case 'NOT':
          return !matches(condition, row);
        case 'banned':
          return row.banned === value;
        case 'banExpires': {
          if (value === null) return row.banExpires === null;
          if (row.banExpires === null) return false;
          const bound = value as { gt?: Date; lte?: Date };
          if (bound.gt) return row.banExpires > bound.gt;
          if (bound.lte) return row.banExpires <= bound.lte;
          throw new Error('unknown banExpires filter');
        }
        case 'lifecycleEmailPreference':
          return row.unsubscribed;
        default:
          throw new Error(`unknown filter key ${key}`);
      }
    });
  }

  const rows: Array<[string, Row, 'active' | 'banned' | 'churned']> = [
    [
      'plain user',
      { banExpires: null, banned: false, unsubscribed: false },
      'active',
    ],
    [
      'unsubscribed user',
      { banExpires: null, banned: false, unsubscribed: true },
      'churned',
    ],
    [
      'permanent ban',
      { banExpires: null, banned: true, unsubscribed: false },
      'banned',
    ],
    [
      'permanent ban, unsubscribed',
      { banExpires: null, banned: true, unsubscribed: true },
      'banned',
    ],
    [
      'temporary ban still running',
      { banExpires: future, banned: true, unsubscribed: false },
      'banned',
    ],
    [
      'temporary ban still running, unsubscribed',
      { banExpires: future, banned: true, unsubscribed: true },
      'banned',
    ],
    [
      'expired temporary ban',
      { banExpires: past, banned: true, unsubscribed: false },
      'active',
    ],
    [
      'expired temporary ban, unsubscribed',
      { banExpires: past, banned: true, unsubscribed: true },
      'churned',
    ],
  ];

  it('adds no constraint without a standing', () => {
    expect(buildUserStandingWhere(undefined, now)).toEqual({});
  });

  it('lists every deletion request, whatever the standing', () => {
    expect(buildUserStandingWhere('deletionRequested', now)).toEqual({
      deletionRequestedAt: { not: null },
    });
  });

  it.each(rows)(
    'puts %s in exactly one standing list',
    (_label, row, expected) => {
      const listedIn = (['active', 'churned', 'banned'] as const).filter(
        (standing) =>
          matches(buildUserStandingWhere(standing, now) as never, row),
      );

      expect(listedIn).toEqual([expected]);
    },
  );
});
