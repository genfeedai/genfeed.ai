import type { InstagramCommentDmService } from '@api/services/reply-bot/instagram-comment-dm.service';
import {
  INSTAGRAM_COMMENT_DM_QUEUE,
  type InstagramCommentDmJobData,
} from '@genfeedai/contracts/queue';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { InstagramCommentDmProcessor } from '@workers/processors/api/queues/instagram-comment-dm/instagram-comment-dm.processor';
import { ProcessorsModule } from '@workers/processors/processors.module';
import { DelayedError, type Job } from 'bullmq';
import { describe, expect, it } from 'vitest';

function setup(retryAt: Date | null) {
  const delayedTo: Array<{ timestamp: number; token?: string }> = [];
  const processor = new InstagramCommentDmProcessor({
    retryHeldComment: async () => retryAt,
  } as unknown as InstagramCommentDmService);
  const job = {
    data: { ruleId: 'rule-1' },
    moveToDelayed: async (timestamp: number, token?: string) => {
      delayedTo.push({ timestamp, token });
    },
  } as unknown as Job<InstagramCommentDmJobData>;
  return { delayedTo, job, processor };
}

describe('InstagramCommentDmProcessor', () => {
  it('finishes the job once the comment is settled', async () => {
    const { delayedTo, job, processor } = setup(null);

    await expect(processor.process(job, 'token')).resolves.toBeUndefined();
    expect(delayedTo).toEqual([]);
  });

  it('puts a comment that is held back again back to delayed', async () => {
    const retryAt = new Date('2026-12-01T10:00:00.000Z');
    const { delayedTo, job, processor } = setup(retryAt);

    await expect(processor.process(job, 'token')).rejects.toBeInstanceOf(
      DelayedError,
    );
    expect(delayedTo).toEqual([
      { timestamp: retryAt.getTime(), token: 'token' },
    ]);
  });

  it('runs in the workers on the queue the API fills', () => {
    expect(
      Reflect.getMetadata(
        'bullmq:processor_metadata',
        InstagramCommentDmProcessor,
      ),
    ).toMatchObject({ name: INSTAGRAM_COMMENT_DM_QUEUE });
    expect(
      Reflect.getMetadata(MODULE_METADATA.PROVIDERS, ProcessorsModule),
    ).toContain(InstagramCommentDmProcessor);
  });
});
