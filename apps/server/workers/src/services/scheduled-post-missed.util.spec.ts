import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import { PublishApprovalStatus } from '@genfeedai/contracts';
import { SCHEDULED_POST_MISSED_AFTER_SECONDS } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import {
  SCHEDULED_POST_MISSED_CODE,
  SCHEDULED_POST_MISSED_MESSAGE,
} from '@workers/services/scheduled-post.constants';
import {
  describeTerminalFailure,
  isLongOverdue,
  isScheduledTimeMissed,
} from '@workers/services/scheduled-post-missed.util';

const NOW = new Date('2026-12-27T12:00:00.000Z');
const before = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);
const LIMIT = SCHEDULED_POST_MISSED_AFTER_SECONDS;
const LATE = before(LIMIT + 1);
const post = (fields: Partial<Record<keyof PostEntity, unknown>>) =>
  fields as unknown as PostEntity;
const releases = (...ids: string[]) =>
  ({
    postGroup: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        ids.includes(where.id) ? { id: where.id } : null,
    },
  }) as unknown as Parameters<typeof isScheduledTimeMissed>[0];

describe('isLongOverdue', () => {
  it.each([
    ['due past the limit', { scheduledDate: LATE }, null, true],
    ['due exactly at the limit', { scheduledDate: before(LIMIT) }, null, false],
    ['still to come', { scheduledDate: before(-60) }, null, false],
    ['without a date', {}, null, false],
    [
      'with a repeat that is due now',
      { nextScheduledDate: before(1), scheduledDate: LATE },
      null,
      false,
    ],
    ['tried a minute ago', { scheduledDate: LATE }, before(60), false],
    [
      'waiting for a rate limit to end',
      { scheduledDate: before(5 * LIMIT) },
      before(-60),
      false,
    ],
    [
      'tried after it came due, but long ago',
      { scheduledDate: before(9 * LIMIT) },
      before(8 * LIMIT),
      true,
    ],
    [
      'tried before it was scheduled again',
      { scheduledDate: before(60) },
      before(9 * LIMIT),
      false,
    ],
  ])('a post %s', (_name, fields, lastTriedAt, expected) => {
    expect(isLongOverdue(post(fields), lastTriedAt, NOW)).toBe(expected);
  });
});

describe('isScheduledTimeMissed', () => {
  const overdue = { groupId: 'group-1', scheduledDate: LATE };
  const check = (
    fields: Parameters<typeof post>[0],
    prisma = releases(),
    lastTriedAt?: Date,
  ) => isScheduledTimeMissed(prisma, post(fields), lastTriedAt, NOW);

  it('is true for an overdue post whose group never was a release', async () => {
    await expect(check(overdue)).resolves.toBe(true);
  });

  it('is false for a post of a release, without a group or on time', async () => {
    await expect(check(overdue, releases('group-1'))).resolves.toBe(false);
    await expect(check({ scheduledDate: LATE })).resolves.toBe(false);
    await expect(
      check({ groupId: 'group-1', scheduledDate: before(60) }),
    ).resolves.toBe(false);
  });

  it('is false for a published approval, whose post may be live', async () => {
    await expect(
      check({
        ...overdue,
        publishApproval: { status: PublishApprovalStatus.PUBLISHED },
      }),
    ).resolves.toBe(false);
  });

  it('counts from the given try instead of the date a later check refreshed', async () => {
    const refreshed = { ...overdue, lastAttemptAt: before(60) };

    await expect(check(refreshed)).resolves.toBe(false);
    await expect(check(refreshed, releases(), LATE)).resolves.toBe(true);
  });
});

describe('describeTerminalFailure', () => {
  const failWhenDue = (scheduledDate: Date) =>
    describeTerminalFailure(
      releases(),
      post({ groupId: 'group-1', scheduledDate }),
      new Error('Approval is already executing.'),
    );

  it('says an overdue post missed its time, whatever stopped it', async () => {
    await expect(
      failWhenDue(new Date('2026-01-01T09:00:00.000Z')),
    ).resolves.toEqual({
      code: SCHEDULED_POST_MISSED_CODE,
      message: SCHEDULED_POST_MISSED_MESSAGE,
    });
  });

  it('keeps the reason of any other post', async () => {
    await expect(failWhenDue(new Date())).resolves.toEqual({
      code: 'publish_validation_failed',
      message: 'Approval is already executing.',
    });
  });
});
