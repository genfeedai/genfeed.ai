import { TrashPurgeService } from '@api/services/trash-purge/trash-purge.service';
import {
  VideoRetentionService,
  type VideoRetentionTotals,
} from '@api/services/video-retention/video-retention.service';
import { Injectable } from '@nestjs/common';

/**
 * Platform schedule handler (hourly): deletes expired, never-posted video
 * files, then the files of items that have been in the Trash for 30 days.
 */
@Injectable()
export class CronVideoRetentionService {
  constructor(
    private readonly retention: VideoRetentionService,
    private readonly trashPurge: TrashPurgeService,
  ) {}

  async expireUnpostedVideos(
    now = new Date(),
  ): Promise<
    VideoRetentionTotals & { trash: { failed: number; purged: number } }
  > {
    const videos = await this.retention.sweep(now);
    const trash = await this.trashPurge.sweep(now);
    return { ...videos, trash };
  }
}
