import { InstagramCommentDmService } from '@api/services/reply-bot/instagram-comment-dm.service';
import {
  INSTAGRAM_COMMENT_DM_QUEUE,
  type InstagramCommentDmJobData,
} from '@genfeedai/contracts/queue';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { DelayedError, type Job } from 'bullmq';

/**
 * A comment can wait for days, and a job that stalled more often than this is
 * failed for good. Running one again is safe: the claims in
 * `InstagramCommentDmService` keep it from sending twice.
 */
const MAX_STALLED_COUNT = 20;

/**
 * Consumer for `INSTAGRAM_COMMENT_DM_QUEUE`: tries a comment again that a
 * rule's cooldown or reply limit held back. A comment that is held back again
 * goes back to delayed as the same job, without using an attempt.
 */
@Processor(INSTAGRAM_COMMENT_DM_QUEUE, {
  concurrency: 5,
  maxStalledCount: MAX_STALLED_COUNT,
})
export class InstagramCommentDmProcessor extends WorkerHost {
  constructor(private readonly commentDmService: InstagramCommentDmService) {
    super();
  }

  async process(
    job: Job<InstagramCommentDmJobData>,
    token?: string,
  ): Promise<void> {
    const retryAt = await this.commentDmService.retryHeldComment(job.data);
    if (!retryAt) {
      return;
    }
    await job.moveToDelayed(retryAt.getTime(), token);
    throw new DelayedError();
  }
}
