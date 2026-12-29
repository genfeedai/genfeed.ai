import { ReviewDecision, TargetExecutionState } from '@genfeedai/contracts';
import type { IPost, IReleaseGroup } from '@genfeedai/contracts/interfaces';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PublishingContentLibraryItem } from '@/features/posts/library/publishing-content-library.helpers';
import { usePublishingItemActions } from './use-publishing-item-actions';

const viewer = vi.hoisted(() => ({ memberRole: 'user' }));
vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  useOptionalUser: () => viewer,
}));
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm: vi.fn() }) }),
);
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => path }),
}));
vi.mock(
  '@/features/posts/hooks/use-confirm-post-removal/use-confirm-post-removal',
  () => ({ useConfirmPostRemoval: () => vi.fn() }),
);
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

const item: PublishingContentLibraryItem = {
  channel: 'twitter',
  createdAt: '2026-01-01T00:00:00.000Z',
  id: 'release-1',
  release: {
    id: 'release-1',
    targets: [{ id: 'post-1', platform: 'twitter' }],
  } as unknown as IReleaseGroup,
  status: 'draft',
  summary: '',
  title: 'A post',
  type: 'post',
};

function canPublishNow(role: string, post: Partial<IPost>): boolean {
  viewer.memberRole = role;
  const { result } = renderHook(() =>
    usePublishingItemActions({
      getPostsService: vi.fn(),
      getReleasesService: vi.fn(),
      onItemRemoved: vi.fn(),
      onOpen: vi.fn(),
      pendingAction: null,
      postsById: new Map([['post-1', { id: 'post-1', ...post } as IPost]]),
      reconcileItem: vi.fn(),
      setPendingAction: vi.fn(),
    }),
  );
  const { overflow } = result.current.renderItemActions(item).props as {
    overflow: { id: string }[];
  };
  return overflow.some(({ id }) => id === 'publish-now:release-1');
}

describe('Publish now in the Posts list', () => {
  const held: Partial<IPost> = {
    policyViolations: [{ detail: 'Reviewed.', rule: 'video_always_reviewed' }],
    targetExecutionState: TargetExecutionState.DRAFT,
  };
  const refused: Partial<IPost> = {
    reviewDecision: ReviewDecision.REJECTED,
    reviewItemId: 'review-1',
  };

  it.each([
    ['a held post', held],
    ['a refused post', refused],
  ])('is offered for %s only to someone who may approve', (_what, post) => {
    expect(canPublishNow('user', post)).toBe(false);
    expect(canPublishNow('creator', post)).toBe(true);
  });

  it('stays there for a plain member on an ordinary draft', () => {
    expect(canPublishNow('user', {})).toBe(true);
  });
});
