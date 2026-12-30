import { FakeBullQueue } from '@api/queues/fake-bullmq-queue';
import { InstagramCommentDmQueueService } from '@api/services/reply-bot/instagram-comment-dm-queue.service';
import type { InstagramCommentDmJobData } from '@genfeedai/contracts/queue';
import { describe, expect, it } from 'vitest';

const JOB_ID = 'instagram-comment-dm-rule-1-c1';
const DATA: InstagramCommentDmJobData = {
  brandId: 'brand-1',
  comment: {
    accountId: 'account-1',
    commentId: 'c1',
    fromId: 'u1',
    mediaId: 'm1',
    notifiedAt: '2026-12-01T09:00:00.000Z',
    text: 'link',
  },
  credentialId: 'credential-1',
  organizationId: 'org-1',
  ruleId: 'rule-1',
  userId: 'user-1',
};

describe('InstagramCommentDmQueueService', () => {
  const later = () => new Date(Date.now() + 60_000);

  it('queues one delayed job per rule and comment', async () => {
    const queue = new FakeBullQueue();
    const service = new InstagramCommentDmQueueService(queue.asQueue());

    await service.schedule(DATA, later());
    await service.schedule(DATA, later());
    await service.schedule({ ...DATA, ruleId: 'rule-2' }, later());

    expect(queue.liveJobIds()).toEqual([
      JOB_ID,
      'instagram-comment-dm-rule-2-c1',
    ]);
    expect(queue.stateOf(JOB_ID)).toBe('delayed');
  });

  it.each(['completed', 'failed'] as const)(
    'is not blocked by a %s job under the same id',
    async (state) => {
      const queue = new FakeBullQueue();
      queue.seed(JOB_ID, state);

      await new InstagramCommentDmQueueService(queue.asQueue()).schedule(
        DATA,
        later(),
      );

      expect(queue.stateOf(JOB_ID)).toBe('delayed');
    },
  );

  it('leaves a job that is running now alone', async () => {
    const queue = new FakeBullQueue();
    queue.seed(JOB_ID, 'active');

    await new InstagramCommentDmQueueService(queue.asQueue()).schedule(
      DATA,
      later(),
    );

    expect(queue.stateOf(JOB_ID)).toBe('active');
  });
});
