import { describe, expect, it } from 'vitest';
import { getActiveRouteValue } from './segmented-control.route';

const INBOX = [
  { href: '/workspace/inbox?view=unread', value: 'unread' },
  { href: '/workspace/inbox?view=all', value: 'all' },
];

describe('getActiveRouteValue', () => {
  it.each([
    ['taskId=task-1&view=all', 'all'],
    ['view=unread', 'unread'],
    ['view=unread&taskId=task-1', 'unread'],
  ])(
    'matches %s independently of query order and unrelated params',
    (search, expected) => {
      expect(getActiveRouteValue(INBOX, '/workspace/inbox', search)).toBe(
        expected,
      );
    },
  );

  it('returns nothing when no link matches', () => {
    expect(getActiveRouteValue(INBOX, '/dashboard', '')).toBeUndefined();
  });

  it('prefers the link that names more of the query', () => {
    const options = [
      { href: '/content/posts', value: 'drafts' },
      { href: '/content/posts?status=scheduled', value: 'scheduled' },
    ];
    expect(
      getActiveRouteValue(options, '/content/posts', 'status=scheduled'),
    ).toBe('scheduled');
    expect(getActiveRouteValue(options, '/content/posts', '')).toBe('drafts');
  });

  it('matches below a link unless it asks for an exact match', () => {
    const options = [
      { href: '/org/1', matchMode: 'exact' as const, value: 'overview' },
      { href: '/org/1/spending', value: 'spending' },
    ];
    expect(getActiveRouteValue(options, '/org/1', '')).toBe('overview');
    expect(getActiveRouteValue(options, '/org/1/spending/2026', '')).toBe(
      'spending',
    );
    expect(getActiveRouteValue(options.slice(0, 1), '/org/1/x', '')).toBe(
      undefined,
    );
  });

  it('counts extra match paths as the link', () => {
    const options = [
      {
        href: '/agent',
        matchPaths: ['/agent/context'],
        value: 'defaults',
      },
      { href: '/agent/other', value: 'other' },
    ];
    expect(getActiveRouteValue(options, '/agent/context', '')).toBe('defaults');
  });

  it('skips disabled links', () => {
    const options = [{ href: '/a', isDisabled: true, value: 'a' }];
    expect(getActiveRouteValue(options, '/a', '')).toBeUndefined();
  });
});
