import { PostCheckService } from '@api/services/post-check/post-check.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Injectable } from '@nestjs/common';
import {
  POST_QUALITY_CHECK_SWEEP_LOCK_KEY,
  ScheduledPostSweepLockService,
} from '@workers/services/scheduled-post-sweep-lock.service';

/** Posts looked at per run; the rest wait for the next minute. */
const POSTS_PER_RUN = 10;
/** Well inside the lock's lifetime: one long video can outlast it. */
const LOCK_RENEWAL_MS = 30_000;

/**
 * Checks posts that are scheduled or waiting for approval, once a minute. One
 * run at a time across every worker, so a slow run is not joined by the next.
 */
@Injectable()
export class CronPostQualityCheckService {
  constructor(
    private readonly postCheck: PostCheckService,
    private readonly sweepLock: ScheduledPostSweepLockService,
    private readonly logger: LoggerService,
  ) {}

  async checkDuePosts(): Promise<void> {
    const lease = await this.sweepLock.acquire(
      POST_QUALITY_CHECK_SWEEP_LOCK_KEY,
    );
    if (!lease) return;
    const renewal = setInterval(() => void lease.extend(), LOCK_RENEWAL_MS);
    try {
      await this.postCheck.checkDuePosts(POSTS_PER_RUN);
    } catch (error: unknown) {
      this.logger.error('Post quality check sweep failed', { error });
    } finally {
      clearInterval(renewal);
      await lease.release();
    }
  }
}
