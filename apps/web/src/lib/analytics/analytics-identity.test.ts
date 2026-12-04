import { describe, expect, it } from 'vitest';
import { buildAnalyticsIdentity } from './analytics-identity';

describe('buildAnalyticsIdentity', () => {
  it('carries the signup email, name and organization of an external account', () => {
    expect(
      buildAnalyticsIdentity(
        {
          fullName: ' Ada Lovelace ',
          id: 'user-1',
          primaryEmailAddress: { emailAddress: ' ada@example.com ' },
        },
        'org-1',
      ),
    ).toEqual({
      id: 'user-1',
      isInternal: false,
      profile: {
        email: 'ada@example.com',
        name: 'Ada Lovelace',
        organizationId: 'org-1',
      },
    });
  });

  it('marks a genfeed.ai address internal, case-insensitively', () => {
    expect(
      buildAnalyticsIdentity({
        fullName: null,
        id: 'user-2',
        primaryEmailAddress: { emailAddress: 'Me@Genfeed.AI' },
      }).isInternal,
    ).toBe(true);
  });

  it('has no profile when the account has no email', () => {
    expect(
      buildAnalyticsIdentity({
        fullName: 'Ada',
        id: 'user-3',
        primaryEmailAddress: null,
      }),
    ).toEqual({ id: 'user-3', isInternal: false, profile: undefined });
  });
});
