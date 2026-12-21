import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { DraftFeedbackService } from '@api/collections/posts/services/draft-feedback.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { describe, expect, it, vi } from 'vitest';

const actor = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  userId: 'user-1',
};

function build(platform: string | null) {
  const create = vi.fn().mockResolvedValue({});
  const prisma = {
    draftFeedbackLink: { create },
    post: {
      findFirst: vi.fn().mockResolvedValue({
        description: 'Draft text',
        platform,
        updatedAt: new Date('2026-12-01T10:00:00.000Z'),
      }),
    },
  } as unknown as Pick<PrismaService, 'draftFeedbackLink' | 'post'>;
  return { create, service: new DraftFeedbackService(prisma) };
}

describe('DraftFeedbackService YouTube stays in the Genfeed app', () => {
  it.each(OUTSIDE_CALLERS)(
    'issues no feedback link for a YouTube draft for %s',
    async (_name, origin) => {
      const { create, service } = build('youtube');

      await expect(
        runWithActionOrigin(origin, () => service.issue(actor, 'post-1', 24)),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);

      expect(create).not.toHaveBeenCalled();
    },
  );

  it.each(OUTSIDE_CALLERS)(
    'still issues a link for a draft on another platform for %s',
    async (_name, origin) => {
      const { create, service } = build('twitter');

      const link = await runWithActionOrigin(origin, () =>
        service.issue(actor, 'post-1', 24),
      );

      expect(link.token).toBeTruthy();
      expect(create).toHaveBeenCalledTimes(1);
    },
  );

  it.each(IN_APP_CALLERS)(
    'still issues a link for a YouTube draft for %s',
    async (_name, origin) => {
      const { create, service } = build('youtube');

      await runWithActionOrigin(origin, () =>
        service.issue(actor, 'post-1', 24),
      );

      expect(create).toHaveBeenCalledTimes(1);
    },
  );
});
