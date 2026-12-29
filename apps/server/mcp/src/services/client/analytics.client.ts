import { ContentType } from '@genfeedai/contracts';
import type { VideoPerformance } from '@mcp/shared/interfaces/analytics.interface';
import type { BaseApiClient } from './base-api-client';

const VIDEO_PERFORMANCE_LIMIT = 500;

/**
 * Read-only analytics. A failed read throws: an empty-but-shaped result would
 * look like content nobody watched.
 */
export class AnalyticsClient {
  constructor(private readonly base: BaseApiClient) {}

  /** The organization's newest measurements that belong to a video. */
  listVideoPerformance(): Promise<VideoPerformance[]> {
    return this.base.request(
      'listing video performance',
      async (http) => {
        const response = await http.get('/content-performance', {
          params: { limit: VIDEO_PERFORMANCE_LIMIT },
        });
        return this.base
          .unwrapResource<VideoPerformance[]>(response)
          .filter(({ contentType }) => contentType === ContentType.VIDEO);
      },
      this.base.failWith('Video analytics are unavailable right now.'),
    );
  }
}
