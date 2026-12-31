import {
  CredentialPlatform,
  PostStatus,
  ReviewDecision,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import PostDetailNeedsYou from '@/features/posts/detail/components/PostDetailNeedsYou';
import { usePostDetailFailedTargets } from '@/features/posts/hooks/use-post-detail/use-post-detail-failed-targets';
import '@testing-library/jest-dom/vitest';

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => vi.fn(),
}));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
vi.mock('@hooks/auth/use-authed-query/use-authed-query', () => ({
  useAuthedQuery: () => ({
    data: {
      targets: [
        {
          id: 'blocked',
          platform: 'twitter',
          executionState: 'failed',
          error: {
            code: 'provider_credits_depleted',
            message: 'Monthly spend cap reached.',
            isRetryable: false,
          },
        },
        {
          id: 'temporary',
          platform: 'instagram',
          executionState: 'failed',
          error: {
            code: 'provider_timeout',
            message: 'Timed out.',
            isRetryable: true,
          },
        },
      ],
    },
  }),
}));

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    (
      ({
        failedAction: 'Retry publish',
        failedDescription: 'This post failed to publish.',
        failedTargetDescription: 'Publishing to {platform} failed.',
        fixQuota: 'Check the provider quota.',
        heldAction: 'Approve and schedule',
        heldDescription: 'Held for review before it can publish.',
        overdueAction: 'Publish now',
        overdueDescription: 'The scheduled time has passed.',
        pendingReviewAction: 'Review',
        pendingReviewDescription: 'Awaiting review before it can publish.',
        qualityCheckDescription: 'Check this post before it goes out',
        title: 'Needs you',
        approverOnly: 'Only an owner, admin or creator can approve posts.',
      })[key] ?? key
    ).replace(/\{(\w+)\}/g, (_match, name) => values?.[name] ?? ''),
}));

const viewer = vi.hoisted(() => ({ memberRole: 'creator' }));
vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  useOptionalUser: () => viewer,
}));

function buildPost(overrides: Partial<IPost> = {}): IPost {
  return {
    createdAt: '2026-01-01T00:00:00.000Z',
    id: 'post-1',
    isDeleted: false,
    status: 'draft',
    targetExecutionState: TargetExecutionState.DRAFT,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  } as unknown as IPost;
}

describe('PostDetailNeedsYou', () => {
  it.each([
    ['creator', true],
    ['user', false],
  ])(
    'offers a %s to approve a paused post in review: %s',
    (role, canApprove) => {
      viewer.memberRole = role;
      render(
        <PostDetailNeedsYou
          isPublished={false}
          onApproveHeld={vi.fn()}
          onReviewHref="/review"
          post={buildPost({
            reviewItemId: 'review-1',
            targetExecutionState: TargetExecutionState.PAUSED,
          })}
        />,
      );
      viewer.memberRole = 'creator';

      expect(
        screen.queryAllByRole('button', { name: 'Approve and schedule' }),
      ).toHaveLength(canApprove ? 1 : 0);
      expect(
        screen.queryAllByText(/Only an owner, admin or creator/),
      ).toHaveLength(canApprove ? 0 : 1);
    },
  );

  it('explains a system pause and never retries it as a failed delivery', () => {
    render(
      <PostDetailNeedsYou
        isPublished={false}
        onReviewHref="/review"
        onRetryPublish={vi.fn()}
        post={buildPost({
          platform: CredentialPlatform.TWITTER,
          targetExecutionState: TargetExecutionState.PAUSED,
          targetError: {
            code: 'schedule_approval_refused',
            message: 'Needs approval.',
            isRetryable: false,
          },
        })}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Needs approval.');
    expect(
      screen.queryByRole('button', { name: 'Retry publish' }),
    ).not.toBeInTheDocument();
  });

  it('renders nothing when the post needs nothing from the viewer', () => {
    const { container } = render(
      <PostDetailNeedsYou
        isPublished
        onReviewHref="/review"
        post={buildPost({
          reviewDecision: ReviewDecision.APPROVED,
          targetExecutionState: TargetExecutionState.PUBLISHED,
        })}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('waits for a post read after the missed window before offering to publish', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-30T10:00:00Z'));
    const view = render(
      <PostDetailNeedsYou
        isPublished={false}
        onPublishNow={vi.fn()}
        onReviewHref="/review"
        post={buildPost({
          reviewDecision: ReviewDecision.APPROVED,
          scheduledDate: '2026-09-30T10:00:05Z',
          targetExecutionState: TargetExecutionState.SCHEDULED,
        })}
      />,
    );
    try {
      expect(
        screen.queryByRole('button', { name: 'Publish now' }),
      ).not.toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(5_001);
      });
      expect(
        screen.queryByRole('button', { name: 'Publish now' }),
      ).not.toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(3600000);
      });
      expect(
        screen.queryByRole('button', { name: 'Publish now' }),
      ).not.toBeInTheDocument();
      const scheduled = buildPost({
        reviewDecision: ReviewDecision.APPROVED,
        scheduledDate: '2026-09-30T10:00:05Z',
        targetExecutionState: TargetExecutionState.SCHEDULED,
      });
      const renderSchedule = (checkedAt: number) => (
        <PostDetailNeedsYou
          isPublished={false}
          onReviewHref="/review"
          onPublishNow={vi.fn()}
          post={scheduled}
          scheduleCheckedAt={checkedAt}
        />
      );
      view.rerender(renderSchedule(Date.now() - 1));
      expect(
        screen.queryByRole('button', { name: 'Publish now' }),
      ).not.toBeInTheDocument();
      view.rerender(renderSchedule(Date.now()));
      expect(
        screen.getByRole('button', { name: 'Publish now' }),
      ).toBeInTheDocument();
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
  });

  it('surfaces a failed post with a retry action', () => {
    const onRetryPublish = vi.fn();
    render(
      <PostDetailNeedsYou
        isPublished={false}
        onRetryPublish={onRetryPublish}
        onReviewHref="/review"
        post={buildPost({
          reviewDecision: ReviewDecision.APPROVED,
          status: PostStatus.FAILED,
          targetExecutionState: TargetExecutionState.FAILED,
        })}
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'Needs you' }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('post-needs-you-row-failed')).getByText(
        'This post failed to publish.',
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry publish' }));
    expect(onRetryPublish).toHaveBeenCalledTimes(1);
  });

  it('renders every publish failure as the destructive alert, not a neutral row', () => {
    render(
      <PostDetailNeedsYou
        failedTargets={[{ id: 'x-post', platform: CredentialPlatform.TWITTER }]}
        isPublished={false}
        onRetryPublish={vi.fn()}
        onRetryTarget={vi.fn()}
        onReviewHref="/review"
        post={buildPost({
          status: PostStatus.FAILED,
          targetExecutionState: TargetExecutionState.FAILED,
        })}
      />,
    );

    for (const testId of [
      'post-needs-you-row-failed',
      'post-needs-you-row-failed-target-x-post',
    ]) {
      const alert = screen.getByTestId(testId);
      expect(alert).toHaveAttribute('role', 'alert');
      expect(alert).toHaveClass('text-destructive');
    }
  });

  it('shows one notice at a time when several channels failed', () => {
    const onRetryTarget = vi.fn();
    render(
      <PostDetailNeedsYou
        failedTargets={[
          { id: 'x-post', platform: CredentialPlatform.TWITTER },
          { id: 'ig-post', platform: CredentialPlatform.INSTAGRAM },
        ]}
        isPublished
        onRetryTarget={onRetryTarget}
        onReviewHref="/review"
        post={buildPost({
          targetExecutionState: TargetExecutionState.PUBLISHED,
        })}
      />,
    );

    expect(screen.getAllByRole('alert')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Retry publish' }));
    expect(onRetryTarget).toHaveBeenLastCalledWith('x-post');

    fireEvent.click(screen.getByRole('button', { name: 'next' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Retry publish' }));
    expect(onRetryTarget).toHaveBeenLastCalledWith('ig-post');
  });

  it('keeps non-failure items as plain rows', () => {
    render(
      <PostDetailNeedsYou
        isPublished={false}
        onApproveHeld={vi.fn()}
        onReviewHref="/review"
        post={buildPost({
          policyViolations: [{ detail: 'Held.', rule: 'guardrail' }],
          targetExecutionState: TargetExecutionState.PAUSED,
        })}
      />,
    );

    expect(screen.getByTestId('post-needs-you-row-held')).not.toHaveAttribute(
      'role',
      'alert',
    );
  });

  it('shows the reason X recorded for a failed post', () => {
    render(
      <PostDetailNeedsYou
        isPublished={false}
        onRetryPublish={vi.fn()}
        onReviewHref="/review"
        post={buildPost({
          status: PostStatus.FAILED,
          targetError: {
            code: '403',
            isRetryable: false,
            message:
              'Request failed with code 403 - You are not allowed to create a Tweet with duplicate content.',
          },
          targetExecutionState: TargetExecutionState.FAILED,
        })}
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'Retry publish' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('fixDuplicate')).toBeVisible();
    expect(
      within(screen.getByTestId('post-needs-you-row-failed')).getByText(
        'Request failed with code 403 - You are not allowed to create a Tweet with duplicate content.',
      ),
    ).toBeInTheDocument();
  });

  it('shows the quota error when an Inbox upload fails before delivery', () => {
    render(
      <PostDetailNeedsYou
        isPublished={false}
        onRetryPublish={vi.fn()}
        onReviewHref="/review"
        post={buildPost({
          platform: CredentialPlatform.TIKTOK,
          status: PostStatus.FAILED,
          targetError: {
            code: 'quota_exceeded',
            isRetryable: false,
            message: 'Quota exceeded',
          },
          targetExecutionState: TargetExecutionState.FAILED,
        })}
      />,
    );

    expect(screen.getByText('Quota exceeded')).toBeVisible();
  });

  it('surfaces a post with review lineage and an unset decision, linking to the review queue', () => {
    render(
      <PostDetailNeedsYou
        isPublished={false}
        onReviewHref="/publishing/approvals"
        post={buildPost({
          reviewTurboRunId: 'batch-1',
          reviewDecision: ReviewDecision.UNSET,
          targetExecutionState: TargetExecutionState.DRAFT,
        })}
      />,
    );

    expect(screen.getByRole('link', { name: 'Review' })).toHaveAttribute(
      'href',
      '/publishing/approvals',
    );
  });

  it('does not treat an ordinary draft with no review lineage as awaiting review', () => {
    const { container } = render(
      <PostDetailNeedsYou
        isPublished={false}
        onReviewHref="/publishing/approvals"
        post={buildPost({
          reviewDecision: ReviewDecision.UNSET,
          targetExecutionState: TargetExecutionState.DRAFT,
        })}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('does not treat a rejected draft as awaiting review, even with review lineage', () => {
    const { container } = render(
      <PostDetailNeedsYou
        isPublished={false}
        onReviewHref="/publishing/approvals"
        post={buildPost({
          reviewTurboRunId: 'batch-1',
          reviewDecision: ReviewDecision.REJECTED,
          targetExecutionState: TargetExecutionState.DRAFT,
        })}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('surfaces an overdue scheduled post', () => {
    const onPublishNow = vi.fn();
    render(
      <PostDetailNeedsYou
        isPublished={false}
        onPublishNow={onPublishNow}
        scheduleCheckedAt={Date.now()}
        onReviewHref="/review"
        post={buildPost({
          reviewDecision: ReviewDecision.APPROVED,
          scheduledDate: '2020-01-01T00:00:00.000Z',
          targetExecutionState: TargetExecutionState.SCHEDULED,
        })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Publish now' }));
    expect(onPublishNow).toHaveBeenCalledTimes(1);
  });

  it('shows what the free check found until the post is published', () => {
    const post = buildPost({
      qualityCheck: {
        attempts: 0,
        checkedAt: '2026-12-29T10:00:00.000Z',
        findings: [
          { code: 'silent', message: 'Nothing can be heard.' },
          { code: 'banned_words', message: 'The text uses a word.' },
        ],
        fingerprint: 'abc',
        state: 'found',
        version: 1,
      },
    });
    const view = (isPublished: boolean) => (
      <PostDetailNeedsYou
        isPublished={isPublished}
        onPublishNow={vi.fn()}
        scheduleCheckedAt={Date.now()}
        onReviewHref="/review"
        post={post}
      />
    );
    const { rerender } = render(view(false));
    expect(
      screen.getByTestId('post-needs-you-row-quality-check'),
    ).toHaveTextContent(
      'Check this post before it goes outNothing can be heard. The text uses a word.',
    );
    rerender(view(true));
    expect(
      screen.queryByTestId('post-needs-you-row-quality-check'),
    ).not.toBeInTheDocument();
  });

  describe('a post a publish hold paused', () => {
    const heldPost = () =>
      buildPost({
        policyViolations: [
          {
            detail: 'Video is always reviewed by a member before it publishes.',
            rule: 'video_always_reviewed',
          },
          {
            detail: 'Do not sound like: generic AI SaaS landing page copy.',
            rule: 'guardrail',
          },
        ],
        targetExecutionState: TargetExecutionState.PAUSED,
      });

    it('shows why it was held and approves it from the page', () => {
      const onApproveHeld = vi.fn();
      render(
        <PostDetailNeedsYou
          isPublished={false}
          onApproveHeld={onApproveHeld}
          onReviewHref="/review"
          post={heldPost()}
        />,
      );

      const row = screen.getByTestId('post-needs-you-row-held');
      expect(
        within(row).getByText('Held for review before it can publish.'),
      ).toBeInTheDocument();
      expect(
        within(row).getByText(
          'Video is always reviewed by a member before it publishes. Do not sound like: generic AI SaaS landing page copy.',
        ),
      ).toBeInTheDocument();

      fireEvent.click(
        within(row).getByRole('button', { name: 'Approve and schedule' }),
      );
      expect(onApproveHeld).toHaveBeenCalledTimes(1);
    });

    it('shows a plain member who may lift the hold instead of letting them', () => {
      viewer.memberRole = 'user';
      render(
        <PostDetailNeedsYou
          isPublished={false}
          onApproveHeld={vi.fn()}
          onReviewHref="/review"
          post={heldPost()}
        />,
      );
      viewer.memberRole = 'creator';

      expect(
        screen.getByText(
          'Held for review before it can publish. Only an owner, admin or creator can approve posts.',
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Approve and schedule' }),
      ).toBeDisabled();
    });

    it('offers reapproval immediately after an edit paused the schedule', () => {
      render(
        <PostDetailNeedsYou
          isPublished={false}
          onApproveHeld={vi.fn()}
          onReviewHref="/review"
          post={buildPost({
            targetExecutionState: TargetExecutionState.PAUSED,
            targetError: {
              code: 'publish_reapproval_required',
              isRetryable: false,
              message: 'Approve your changes to resume scheduling.',
            },
          })}
        />,
      );
      expect(
        screen.getByText('Approve your changes to resume scheduling.'),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Approve and schedule' }),
      ).toBeInTheDocument();
    });

    it('approves a paused post whose review has no decision from the page', () => {
      const onApproveHeld = vi.fn();
      render(
        <PostDetailNeedsYou
          isPublished={false}
          onApproveHeld={onApproveHeld}
          onReviewHref="/review"
          post={buildPost({
            reviewDecision: ReviewDecision.UNSET,
            reviewItemId: 'review-1',
            targetExecutionState: TargetExecutionState.PAUSED,
          })}
        />,
      );

      expect(
        screen.getByText('Awaiting review before it can publish.'),
      ).toBeInTheDocument();
      // Approvals takes drafts only, so a link there would lead nowhere.
      expect(screen.queryByRole('link', { name: 'Review' })).toBeNull();
      fireEvent.click(
        screen.getByRole('button', { name: 'Approve and schedule' }),
      );
      expect(onApproveHeld).toHaveBeenCalledTimes(1);
    });

    it('does not offer approval for a pause nothing held', () => {
      const { container } = render(
        <PostDetailNeedsYou
          isPublished={false}
          onApproveHeld={vi.fn()}
          onReviewHref="/review"
          post={buildPost({
            policyViolations: [],
            targetExecutionState: TargetExecutionState.PAUSED,
          })}
        />,
      );

      expect(container).toBeEmptyDOMElement();
    });

    it('does not offer approval once the post is scheduled again', () => {
      render(
        <PostDetailNeedsYou
          isPublished={false}
          onApproveHeld={vi.fn()}
          onReviewHref="/review"
          post={{
            ...heldPost(),
            scheduledDate: '2099-01-01T10:00:00Z',
            targetExecutionState: TargetExecutionState.SCHEDULED,
          }}
        />,
      );

      expect(
        screen.queryByTestId('post-needs-you-row-held'),
      ).not.toBeInTheDocument();
    });
  });

  it('shows quota guidance for a blocked sibling and retry for a timed-out sibling', () => {
    const post = buildPost({
      groupId: 'release',
      targetExecutionState: TargetExecutionState.PUBLISHED,
    });
    const { result } = renderHook(() => usePostDetailFailedTargets(post));
    render(
      <PostDetailNeedsYou
        post={post}
        isPublished
        onReviewHref="/review"
        failedTargets={result.current.failedTargets}
        onRetryTarget={result.current.retryTarget}
      />,
    );
    const blocked = screen.getByTestId(
      'post-needs-you-row-failed-target-blocked',
    );
    expect(blocked).toHaveTextContent(
      'Monthly spend cap reached. Check the provider quota.',
    );
    expect(within(blocked).queryByRole('button')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'next' }));
    const temporary = screen.getByTestId(
      'post-needs-you-row-failed-target-temporary',
    );
    expect(
      within(temporary).getByRole('button', { name: 'Retry publish' }),
    ).toBeVisible();
  });

  it('offers a retry for a failed channel of the same release', () => {
    const onRetryTarget = vi.fn();
    render(
      <PostDetailNeedsYou
        failedTargets={[
          {
            id: 'x-post',
            message: 'Your monthly spend cap has been reached.',
            platform: CredentialPlatform.TWITTER,
          },
        ]}
        isPublished
        onRetryTarget={onRetryTarget}
        onReviewHref="/review"
        post={buildPost({
          reviewDecision: ReviewDecision.APPROVED,
          targetExecutionState: TargetExecutionState.PUBLISHED,
        })}
      />,
    );

    const row = screen.getByTestId('post-needs-you-row-failed-target-x-post');
    expect(row).toHaveTextContent('Publishing to');
    expect(row).toHaveTextContent('Your monthly spend cap has been reached.');

    fireEvent.click(within(row).getByRole('button', { name: 'Retry publish' }));

    expect(onRetryTarget).toHaveBeenCalledWith('x-post');
  });

  it('disables the retry of the channel that is being retried', () => {
    render(
      <PostDetailNeedsYou
        failedTargets={[{ id: 'x-post', platform: CredentialPlatform.TWITTER }]}
        isPublished
        onRetryTarget={vi.fn()}
        onReviewHref="/review"
        post={buildPost({
          targetExecutionState: TargetExecutionState.PUBLISHED,
        })}
        retryingTargetId="x-post"
      />,
    );

    expect(
      within(
        screen.getByTestId('post-needs-you-row-failed-target-x-post'),
      ).getByRole('button', { name: 'Retry publish' }),
    ).toBeDisabled();
  });
});
