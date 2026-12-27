import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import {
  SCHEDULED_POST_MISSED_AFTER_SECONDS,
  SCHEDULED_POST_MISSED_MESSAGE,
} from '@workers/services/scheduled-post.constants';
import {
  assertScheduledTimeNotMissed,
  readMissedTime,
} from '@workers/services/scheduled-post-missed.util';

const NOW = new Date('2026-12-27T12:00:00.000Z');
const before = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);
const LATE = before(SCHEDULED_POST_MISSED_AFTER_SECONDS + 1);
const post = (fields: Partial<Record<keyof PostEntity, unknown>>) =>
  fields as unknown as PostEntity;

describe('readMissedTime', () => {
  it.each([
    ['a time past the limit', { scheduledDate: LATE }, LATE],
    [
      'a time exactly at the limit',
      { scheduledDate: before(SCHEDULED_POST_MISSED_AFTER_SECONDS) },
      null,
    ],
    ['a time still to come', { scheduledDate: before(-60) }, null],
    ['no time at all', {}, null],
    [
      'a retry that is due now',
      { nextScheduledDate: before(1), scheduledDate: LATE },
      null,
    ],
    [
      'an attempt made after it came due',
      { lastAttemptAt: before(60), scheduledDate: LATE },
      null,
    ],
    [
      'an attempt made before it was scheduled again',
      { lastAttemptAt: before(86_400), scheduledDate: LATE },
      LATE,
    ],
  ])('with %s', (_name, fields, expected) => {
    expect(readMissedTime(post(fields), NOW)).toEqual(expected);
  });
});

describe('assertScheduledTimeNotMissed', () => {
  const check = (fields: Parameters<typeof post>[0], releases: string[]) =>
    assertScheduledTimeNotMissed(
      {
        postGroup: {
          findUnique: async ({ where }: { where: { id: string } }) =>
            releases.includes(where.id) ? { id: where.id } : null,
        },
      } as unknown as Parameters<typeof assertScheduledTimeNotMissed>[0],
      post(fields),
      NOW,
    );

  it('refuses an overdue post whose group never was a release', async () => {
    await expect(
      check({ groupId: 'group-1', scheduledDate: LATE }, []),
    ).rejects.toThrow(SCHEDULED_POST_MISSED_MESSAGE);
  });

  it.each([
    ['of a release', { groupId: 'group-1', scheduledDate: LATE }, ['group-1']],
    ['without a group', { scheduledDate: LATE }, []],
    ['that is on time', { groupId: 'group-1', scheduledDate: before(60) }, []],
  ])('lets a post %s through', async (_name, fields, releases) => {
    await expect(check(fields, releases)).resolves.toBeUndefined();
  });
});
