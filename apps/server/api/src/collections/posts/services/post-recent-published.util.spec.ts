import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { listRecentPublishedTexts } from '@api/collections/posts/services/post-recent-published.util';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

describe('listRecentPublishedTexts', () => {
  const prisma = asPrismaService({
    post: {
      findMany: vi.fn().mockResolvedValue([{ description: 'Published text' }]),
    },
  });
  const readYoutube = () =>
    listRecentPublishedTexts(prisma, 'org-1', 'brand-1', 'youtube', 5);

  it.each(OUTSIDE_CALLERS)(
    'refuses %s the published YouTube texts',
    async (_name, caller) => {
      await expect(
        runWithActionOrigin(caller, readYoutube),
      ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
    },
  );

  it.each(IN_APP_CALLERS)('returns them to %s', async (_name, caller) => {
    await expect(runWithActionOrigin(caller, readYoutube)).resolves.toEqual([
      'Published text',
    ]);
  });
});
