import type { ApiKeyHelperService } from '@api/services/api-key/api-key-helper.service';
import type { ByokService } from '@api/services/byok/byok.service';
import { readHeygenVideoStatus } from '@api/services/integrations/heygen/heygen-video-status';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import { describe, expect, it } from 'vitest';

const JOB = 'heygen-translation-request:output-1';

function readStatus(listed: unknown[], jobId = JOB) {
  const replies: Record<string, unknown> = {
    'https://api.heygen.com/v3/videos/avatar-1': {
      data: { status: 'completed', video_url: 'https://cdn.test/avatar.mp4' },
    },
    'https://api.heygen.com/v3/video-translations/t1': {
      data: { status: 'completed', video_url: 'https://cdn.test/t1.mp4' },
    },
    'https://api.heygen.com/v3/video-translations?limit=100': {
      data: listed,
      has_more: false,
    },
  };
  return readHeygenVideoStatus(
    jobId,
    'org-1',
    {
      resolveApiKey: async () => ({ apiKey: 'key' }),
    } as unknown as ByokService,
    {} as ApiKeyHelperService,
    {
      get: (url: string) => of({ data: replies[url] }),
    } as unknown as HttpService,
    createMockLogger(),
  );
}

describe('readHeygenVideoStatus for an unconfirmed translation', () => {
  it('returns the finished video of the job HeyGen started', async () => {
    await expect(
      readStatus([{ callback_id: 'output-1', id: 't1' }]),
    ).resolves.toMatchObject({
      jobId: JOB,
      status: 'completed',
      videoUrl: 'https://cdn.test/t1.mp4',
    });
  });

  it('does not call a job failed because HeyGen does not list it', async () => {
    await expect(readStatus([])).resolves.toMatchObject({ status: 'unknown' });
  });
});

describe('readHeygenVideoStatus for an avatar video', () => {
  it('reads it from the avatar video endpoint', async () => {
    await expect(readStatus([], 'avatar-1')).resolves.toMatchObject({
      status: 'completed',
      videoUrl: 'https://cdn.test/avatar.mp4',
    });
  });
});
