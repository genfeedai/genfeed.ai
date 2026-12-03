import { describe, expect, it } from 'vitest';
import { getUserStanding, isUserBanned } from './user-standing.helpers';

const NOW = Date.parse('2026-12-03T12:00:00Z');

describe('getUserStanding', () => {
  it.each([
    ['a user with no flags', {}, 'active'],
    [
      'an unsubscribed user',
      {
        lifecycleEmailPreference: {
          marketingUnsubscribedAt: '2026-12-01T00:00:00Z',
        },
      },
      'churned',
    ],
    [
      'a user who never unsubscribed',
      { lifecycleEmailPreference: { marketingUnsubscribedAt: null } },
      'active',
    ],
    ['a permanently banned user', { banned: true, banExpires: null }, 'banned'],
    [
      'a ban that has not expired',
      { banned: true, banExpires: '2026-12-10T00:00:00Z' },
      'banned',
    ],
    [
      'a ban that has expired',
      { banned: true, banExpires: '2026-12-01T00:00:00Z' },
      'active',
    ],
    [
      'a banned user who also unsubscribed',
      {
        banned: true,
        lifecycleEmailPreference: {
          marketingUnsubscribedAt: '2026-12-01T00:00:00Z',
        },
      },
      'banned',
    ],
  ])('reads %s as %s', (_label, user, standing) => {
    expect(getUserStanding(user, NOW)).toBe(standing);
  });

  it('treats an unreadable expiry as still banned', () => {
    expect(isUserBanned({ banned: true, banExpires: 'not a date' }, NOW)).toBe(
      true,
    );
  });
});
