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
  const unsubscribed = {
    lifecycleEmailPreference: {
      is: { marketingUnsubscribedAt: { not: null } },
    },
  };

  it('adds no constraint without a standing', () => {
    expect(buildUserStandingWhere(undefined)).toEqual({});
  });

  it('selects banned users', () => {
    expect(buildUserStandingWhere('banned')).toEqual({ banned: true });
  });

  it('selects unsubscribed users who are not banned as churned', () => {
    expect(buildUserStandingWhere('churned')).toEqual({
      banned: false,
      ...unsubscribed,
    });
  });

  it('selects everyone neither banned nor unsubscribed as active', () => {
    expect(buildUserStandingWhere('active')).toEqual({
      banned: false,
      NOT: unsubscribed,
    });
  });
});
