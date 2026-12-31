import {
  CredentialPlatform,
  IngredientCategory,
  PostCategory,
  PostStatus,
  ReviewDecision,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PostDetailSidebar from '@/features/posts/components/posts/post-detail-sidebar/PostDetailSidebar';
import type { PostDetailSidebarProps } from '@/props/components/post-detail-sidebar.props';

vi.mock('@/features/posts/detail/components/PublishedPostPerformance', () => ({
  default: ({ postId }: { postId: string }) => (
    <section aria-label="Performance">Measured {postId}</section>
  ),
}));

vi.mock('./PostSidebarLinkStats', () => ({
  default: () => <p>Link clicks</p>,
}));
vi.mock('./PostSidebarLinkTracking', () => ({
  default: () => <p>Link tracking</p>,
}));

const typicalViews = vi.hoisted(() => ({
  current: null as null | Record<string, unknown>,
}));
vi.mock('./use-typical-views', () => ({
  useTypicalViews: (_post: unknown, isEnabled: boolean) =>
    isEnabled ? typicalViews.current : null,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/posts/post-1',
  useRouter: () => ({ prefetch: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => ({ toString: () => '' }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ brandSlug: 'main', orgSlug: 'acme' }),
}));

vi.mock('@/hooks/ui/evaluation/use-evaluation/use-evaluation', () => ({
  useEvaluation: () => ({
    evaluate: vi.fn(),
    evaluation: null,
    isEvaluating: false,
  }),
}));

vi.mock('@genfeedai/helpers/formatting/timezone/timezone.helper', () => ({
  getBrowserTimezone: () => 'UTC',
  resolveTimeZone: (candidate: string | null | undefined, fallback = 'UTC') => {
    const timeZone = candidate?.trim();
    return timeZone ? timeZone : fallback;
  },
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: ReactNode;
    href: string;
    'aria-label'?: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@/components/evaluation/card/EvaluationCard', () => ({
  default: () => <div data-testid="evaluation-row">Evaluation row</div>,
}));

vi.mock('@ui/lazy/masonry/LazyMasonry', () => ({
  LazyMasonryImage: ({
    image,
    onClickIngredient,
  }: {
    image: { id: string };
    onClickIngredient?: (ingredient: { id: string }) => void;
  }) => (
    <button type="button" onClick={() => onClickIngredient?.(image)}>
      {`Tile ${image.id}`}
    </button>
  ),
  LazyMasonryVideo: () => null,
}));

vi.mock('@ui/layouts/lightbox/MediaLightbox', () => ({
  default: ({
    items,
    open,
    startIndex,
  }: {
    items: { id: string }[];
    open: boolean;
    startIndex: number;
  }) =>
    open ? (
      <div data-testid="lightbox">{`${items.length} items, opened at ${startIndex}`}</div>
    ) : null,
}));

const { tiktokState } = vi.hoisted(() => ({
  tiktokState: { isReady: false },
}));

vi.mock(
  '@/features/posts/components/posts/tiktok-publishing/TikTokPublishingSettings',
  () => ({
    default: function TikTokPublishingSettingsStub({
      onReadinessChange,
    }: {
      onReadinessChange?: (isReady: boolean) => void;
    }) {
      useEffect(() => {
        onReadinessChange?.(tiktokState.isReady);
      }, [onReadinessChange]);

      return <div>TikTok publishing settings</div>;
    },
  }),
);

vi.mock(
  '@/features/posts/components/posts/youtube-publishing/YouTubePublishingSettings',
  () => ({
    default: function YouTubePublishingSettingsStub() {
      return <div>YouTube publishing settings</div>;
    },
  }),
);

const openSchedule = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));

const baseProps: PostDetailSidebarProps = {
  analyticsStats: [],
  credential: undefined,
  isSavingSchedule: false,
  isScheduleDirty: false,
  onScheduleChange: vi.fn(),
  onScheduleSave: vi.fn(),
  post: null,
  scheduleDraft: '',
};

const seoBreakdown = {
  breakdown: {
    contentStructure: 16,
    keywordPlacement: 18,
    links: 5,
    media: 7,
    metaOptimization: 10,
    readability: 12,
    technicalSignals: 8,
  },
  checks: [],
  meta: {
    fleschReadingEase: 61,
    keywordDensity: null,
    llmApplied: false,
    maxAvailable: 100,
    scoredAt: '2026-06-28T12:00:00.000Z',
    targetKeyword: null,
    wordCount: 120,
  },
  rating: 'good',
  suggestions: ['Add a more specific title.'],
};

describe('PostDetailSidebar', () => {
  afterEach(() => {
    typicalViews.current = null;
  });

  it('renders null when no post is provided', () => {
    const { container } = render(<PostDetailSidebar {...baseProps} />);
    expect(container.firstChild).toBeNull();
  });

  it('shows the destination once with handle, status, and facts', () => {
    render(
      <PostDetailSidebar
        {...baseProps}
        credential={
          {
            externalAvatar: 'https://example.com/avatar.png',
            externalHandle: 'genfeed',
            externalName: 'Main account',
          } as never
        }
        post={
          {
            category: PostCategory.VIDEO,
            id: 'post-1',
            platform: CredentialPlatform.INSTAGRAM,
            scheduledDate: '2026-10-20T10:00:00.000Z',
            seoScore: 76,
            status: PostStatus.SCHEDULED,
            url: 'https://example.com/post',
          } as never
        }
      />,
    );

    const destination = screen.getByTestId('post-destination');
    expect(within(destination).getAllByText('Instagram')).toHaveLength(1);
    expect(screen.getAllByText(/@genfeed/)).toHaveLength(1);
    expect(destination).toHaveTextContent('Main account');
    expect(destination).toHaveTextContent(PostStatus.SCHEDULED);
    expect(destination).toHaveTextContent('SEO 76');
    expect(destination).toHaveTextContent('Scheduled');
    expect(
      screen.queryByRole('link', { name: 'Open on platform' }),
    ).not.toBeInTheDocument();
  });

  it('shows a paused post as paused even while its legacy status is scheduled', () => {
    render(
      <PostDetailSidebar
        {...baseProps}
        post={
          {
            id: 'post-1',
            platform: CredentialPlatform.INSTAGRAM,
            scheduledDate: '2026-12-04T17:00:00.000Z',
            status: PostStatus.SCHEDULED,
            targetExecutionState: TargetExecutionState.PAUSED,
          } as Partial<IPost> as IPost
        }
      />,
    );

    const destination = screen.getByTestId('post-destination');
    expect(within(destination).getByText('paused')).toBeVisible();
    expect(
      within(destination).queryByText(PostStatus.SCHEDULED),
    ).not.toBeInTheDocument();
  });

  it('shows a confirmed TikTok Inbox receipt as an unpublished handoff', () => {
    render(
      <PostDetailSidebar
        {...baseProps}
        post={
          {
            category: PostCategory.VIDEO,
            externalId: 'provider-receipt',
            id: 'post-1',
            ingredients: [],
            platform: CredentialPlatform.TIKTOK,
            status: PostStatus.PUBLIC,
            targetExecutionState: TargetExecutionState.PUBLISHED,
          } as Partial<IPost> as IPost
        }
      />,
    );

    expect(screen.getByText('Delivered')).toBeVisible();
    expect(
      screen.getByText('Open your TikTok Inbox to finish editing and publish.'),
    ).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: 'Published' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Open on platform' }),
    ).not.toBeInTheDocument();
  });

  it('shows a delivered Dev.to draft as waiting on the provider, not published', () => {
    render(
      <PostDetailSidebar
        {...baseProps}
        post={
          {
            category: PostCategory.ARTICLE,
            externalId: 'article-1',
            id: 'post-1',
            ingredients: [],
            platform: CredentialPlatform.DEV_TO,
            status: PostStatus.PUBLIC,
            targetExecutionState: TargetExecutionState.PUBLISHED,
            url: 'https://dev.to/me/title-temp-slug-1',
          } as Partial<IPost> as IPost
        }
      />,
    );

    expect(screen.getByText('Draft on Dev.to')).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: 'Published' }),
    ).not.toBeInTheDocument();
  });

  it('keeps a confirmed direct TikTok publication distinct from an Inbox receipt', () => {
    render(
      <PostDetailSidebar
        {...baseProps}
        post={
          {
            category: PostCategory.VIDEO,
            externalId: 'provider-receipt',
            id: 'post-1',
            ingredients: [],
            platform: CredentialPlatform.TIKTOK,
            publicationDate: '2026-11-19T18:30:00.000Z',
            status: PostStatus.PUBLIC,
            targetExecutionState: TargetExecutionState.PUBLISHED,
          } as Partial<IPost> as IPost
        }
      />,
    );

    expect(screen.getByRole('heading', { name: 'Published' })).toBeVisible();
    expect(screen.queryByText('Delivered')).not.toBeInTheDocument();
  });

  it('gives the post, its schedule and its checks a view each', async () => {
    const user = userEvent.setup();
    const post = {
      id: 'post-1',
      platform: 'twitter',
      status: PostStatus.DRAFT,
    } as never;
    const { rerender } = render(
      <PostDetailSidebar {...baseProps} post={post} />,
    );

    expect(screen.queryByText('Preview body')).toBeNull();

    rerender(
      <PostDetailSidebar
        {...baseProps}
        post={post}
        preview={<div>Preview body</div>}
      />,
    );

    const views = within(
      screen.getByRole('toolbar', { name: 'Post sections' }),
    );
    for (const view of views.getAllByRole('button')) {
      // Icon only: the name comes from the label, not from visible text.
      expect(view).toHaveTextContent('');
    }
    expect(screen.getByText('Preview body')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Post' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('Link tracking')).toBeVisible();
    // Clicks cannot exist before the post is live.
    expect(screen.queryByText('Link clicks')).toBeNull();
    expect(screen.queryByTestId('post-when-dock')).toBeNull();
    expect(screen.queryByTestId('evaluation-row')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Schedule' }));

    expect(screen.getByTestId('post-when-dock')).toBeVisible();
    // The post stays mounted so TikTok readiness survives the switch.
    expect(screen.getByText('Preview body')).not.toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Checks' }));

    // The section starts right under the header, not below a tall preview.
    expect(screen.getByText('Preview body')).not.toBeVisible();
    expect(screen.getByTestId('evaluation-row')).toBeVisible();
    expect(screen.queryByTestId('post-when-dock')).toBeNull();

    // No measured history on the account: no tab, and never a guess.
    expect(screen.queryByRole('button', { name: 'Typical views' })).toBeNull();
  });

  it("shows the account's own typical views before a post is live", async () => {
    typicalViews.current = {
      format: 'caption',
      medianViews: 420,
      sampleSize: 12,
    };
    render(
      <PostDetailSidebar
        {...baseProps}
        post={
          {
            id: 'post-1',
            platform: 'twitter',
            status: PostStatus.SCHEDULED,
          } as never
        }
      />,
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Typical views' }),
    );

    expect(screen.getByText('420')).toBeVisible();
    expect(screen.getByText(/last 12 text posts/)).toBeVisible();
  });

  it('offers a Performance tab, not an estimate, once a post is published', async () => {
    const user = userEvent.setup();

    render(
      <PostDetailSidebar
        {...baseProps}
        analyticsStats={[{ label: 'Views', value: '1.2K' }] as never}
        post={
          {
            id: 'post-1',
            platform: 'instagram',
            publicationDate: '2026-03-10T10:00:00.000Z',
            status: PostStatus.PUBLIC,
            url: 'https://example.com/post',
          } as never
        }
      />,
    );

    expect(screen.getByRole('button', { name: 'Published' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('link', { name: /View/ })).toHaveAttribute(
      'href',
      'https://example.com/post',
    );
    expect(screen.queryByRole('button', { name: 'Typical views' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Schedule' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Performance' }));

    expect(screen.getByText('Measured post-1')).toBeVisible();
    expect(screen.getByText('Link clicks')).toBeVisible();
    expect(screen.getByRole('region', { name: 'Performance' })).toBeVisible();
  });

  it('renders lineage and review state when review metadata is present', () => {
    render(
      <PostDetailSidebar
        {...baseProps}
        post={
          {
            id: 'post-1',
            platform: 'instagram',
            publicationDate: '2026-03-10T10:00:00.000Z',
            status: PostStatus.PUBLIC,
            url: 'https://example.com/post',
          } as never
        }
        reviewSummary={{
          generationId: 'gen-123',
          promptUsed: 'Write a launch clip',
          reviewTurboRunId: 'batch-1',
          reviewDecision: ReviewDecision.REQUEST_CHANGES,
          reviewEvents: [
            {
              decision: 'request_changes',
              feedback: 'Needs a stronger hook.',
              reviewedAt: '2026-03-10T12:00:00.000Z',
            },
          ],
          reviewedAt: '2026-03-10T12:00:00.000Z',
          reviewFeedback: 'Needs a stronger hook.',
          reviewItemId: 'item-1',
          sourceActionId: 'action-1',
          sourceWorkflowName: 'Clip Workflow',
        }}
      />,
    );

    // Lineage sits in the Details tab, collapsed; its summary shows the decision.
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.queryByText('Clip Workflow')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Lineage/ }));

    expect(screen.getByText('Clip Workflow')).toBeInTheDocument();
    expect(screen.getByText('gen-123')).toBeInTheDocument();
    expect(screen.getByText('Write a launch clip')).toBeInTheDocument();
    expect(screen.getByText('Review State')).toBeInTheDocument();
    // Section summary + decision row + review event.
    expect(screen.getAllByText('Changes requested')).toHaveLength(3);
    expect(screen.getAllByText('Needs a stronger hook.')).toHaveLength(2);
  });

  it('renders the SEO row and forwards the score action', () => {
    const onScoreSeo = vi.fn();

    render(
      <PostDetailSidebar
        {...baseProps}
        post={
          {
            id: 'post-1',
            platform: 'twitter',
            seoBreakdown,
            seoScore: 76,
            status: PostStatus.DRAFT,
          } as never
        }
        onScoreSeo={onScoreSeo}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Checks' }));

    expect(screen.getByRole('meter', { name: 'SEO' })).toHaveAttribute(
      'aria-valuenow',
      '76',
    );
    expect(screen.getByText('Add a more specific title.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'SEO: Score again' }));

    expect(onScoreSeo).toHaveBeenCalledTimes(1);
  });

  it('shows the checks only while the Checks tab is open', () => {
    render(
      <PostDetailSidebar
        {...baseProps}
        post={
          {
            id: 'post-1',
            platform: 'twitter',
            status: PostStatus.DRAFT,
          } as never
        }
      />,
    );

    expect(screen.queryByTestId('evaluation-row')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Checks' }));

    expect(screen.getByTestId('evaluation-row')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Post' }));

    expect(screen.queryByTestId('evaluation-row')).not.toBeInTheDocument();
  });

  it('disables publishing and offers to connect a channel when the post has no account', () => {
    render(
      <PostDetailSidebar
        {...baseProps}
        connectChannelHref="/acme/brand/settings/profile"
        post={
          {
            id: 'post-1',
            platform: CredentialPlatform.LINKEDIN,
            status: PostStatus.DRAFT,
          } as never
        }
        onPublishNow={vi.fn()}
      />,
    );

    openSchedule();
    expect(screen.getByRole('button', { name: 'Publish now' })).toBeDisabled();
    expect(screen.getByTestId('post-when-readiness')).toHaveTextContent(
      'Connect a channel to publish',
    );
    expect(
      screen.getByRole('link', { name: 'Connect a channel' }),
    ).toHaveAttribute('href', '/acme/brand/settings/profile');
  });

  it('lets a draft with no channel pick one of the connected accounts', async () => {
    const onSelectChannel = vi.fn();
    render(
      <PostDetailSidebar
        {...baseProps}
        channelOptions={
          [
            {
              externalHandle: 'northwindai',
              id: 'cred-li',
              platform: CredentialPlatform.LINKEDIN,
            },
          ] as never
        }
        connectChannelHref="/acme/brand/settings/profile"
        onSelectChannel={onSelectChannel}
        post={{ id: 'post-1', status: PostStatus.DRAFT } as never}
      />,
    );

    // Publishing stays blocked until the pick lands.
    openSchedule();
    expect(screen.getByTestId('post-when-readiness')).toHaveTextContent(
      'Connect a channel to publish',
    );

    await userEvent.click(
      screen.getByRole('radio', { name: '@northwindai, LinkedIn' }),
    );

    expect(onSelectChannel).toHaveBeenCalledWith('cred-li');
  });

  it('asks to reconnect when the post account is disconnected', () => {
    render(
      <PostDetailSidebar
        {...baseProps}
        connectChannelHref="/acme/brand/settings/profile"
        post={
          {
            credential: { id: 'credential-1', isConnected: false },
            id: 'post-1',
            platform: CredentialPlatform.LINKEDIN,
            status: PostStatus.DRAFT,
          } as never
        }
        onPublishNow={vi.fn()}
      />,
    );

    openSchedule();
    expect(screen.getByRole('button', { name: 'Publish now' })).toBeDisabled();
    expect(screen.getByTestId('post-when-readiness')).toHaveTextContent(
      'Reconnect the channel to publish',
    );
  });

  it('disables publishing until TikTok settings report ready', () => {
    tiktokState.isReady = false;
    const onTikTokReadinessChange = vi.fn();
    const post = {
      category: PostCategory.VIDEO,
      credentialId: 'credential-1',
      id: 'post-1',
      ingredients: [{ id: 'video-1' }],
      platform: CredentialPlatform.TIKTOK,
      status: PostStatus.DRAFT,
    } as never;
    const { unmount } = render(
      <PostDetailSidebar
        {...baseProps}
        post={post}
        onPublishNow={vi.fn()}
        onTikTokReadinessChange={onTikTokReadinessChange}
      />,
    );

    expect(screen.getByText('TikTok publishing settings')).toBeVisible();
    openSchedule();
    expect(screen.getByRole('button', { name: 'Publish now' })).toBeDisabled();
    expect(screen.getByTestId('post-when-readiness')).toHaveTextContent(
      'Finish TikTok settings',
    );
    expect(onTikTokReadinessChange).toHaveBeenLastCalledWith(false);
    unmount();

    tiktokState.isReady = true;
    render(
      <PostDetailSidebar
        {...baseProps}
        post={post}
        onPublishNow={vi.fn()}
        onTikTokReadinessChange={onTikTokReadinessChange}
      />,
    );

    openSchedule();
    expect(screen.getByRole('button', { name: 'Publish now' })).toBeEnabled();
    expect(screen.queryByTestId('post-when-readiness')).toBeNull();
    expect(onTikTokReadinessChange).toHaveBeenLastCalledWith(true);
  });

  it('shows YouTube settings for unpublished YouTube posts only', () => {
    function buildPost(platform: CredentialPlatform): IPost {
      return {
        category: PostCategory.VIDEO,
        id: 'post-1',
        ingredients: [{ id: 'video-1' }],
        platform,
        status: PostStatus.DRAFT,
      } as unknown as IPost;
    }
    const { unmount } = render(
      <PostDetailSidebar
        {...baseProps}
        post={buildPost(CredentialPlatform.YOUTUBE)}
        onPublishNow={vi.fn()}
      />,
    );

    expect(screen.getByTestId('inspector-youtube')).toBeInTheDocument();
    expect(screen.getByText('YouTube publishing settings')).toBeVisible();
    unmount();

    render(
      <PostDetailSidebar
        {...baseProps}
        post={buildPost(CredentialPlatform.TWITTER)}
        onPublishNow={vi.fn()}
      />,
    );

    expect(
      screen.queryByText('YouTube publishing settings'),
    ).not.toBeInTheDocument();
  });

  it('shows the published state with a view link and no publish button', () => {
    render(
      <PostDetailSidebar
        {...baseProps}
        onPublishNow={vi.fn()}
        post={
          {
            id: 'post-1',
            platform: 'instagram',
            publicationDate: '2026-03-10T10:00:00.000Z',
            status: PostStatus.PUBLIC,
            url: 'https://example.com/post',
          } as never
        }
      />,
    );

    expect(
      screen.getByRole('link', { name: 'View on Instagram' }),
    ).toHaveAttribute('href', 'https://example.com/post');
    expect(
      screen.queryByRole('button', { name: 'Publish now' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('TikTok publishing settings'),
    ).not.toBeInTheDocument();
  });

  describe('on the published post page', () => {
    const publishedPost = {
      category: PostCategory.IMAGE,
      id: 'post-1',
      ingredients: [],
      platform: CredentialPlatform.TWITTER,
      publicationDate: '2026-12-07T16:12:00.000Z',
      status: PostStatus.PUBLIC,
      url: 'https://x.com/genfeed/status/1',
    } as never;
    const publishedPage = {
      isHiddenFromProfile: false,
      isUpdatingProfileVisibility: false,
      onHiddenFromProfileChange: vi.fn(),
    };

    it('shows the post details instead of the section tabs and keeps the view link', () => {
      render(
        <PostDetailSidebar
          {...baseProps}
          analyticsStats={[
            { accent: '', icon: () => null, label: 'Views', value: '12' },
          ]}
          post={publishedPost}
          publishedPage={publishedPage}
          reviewSummary={{ sourceWorkflowName: 'Provider card' }}
        />,
      );

      const details = within(screen.getByTestId('post-published-details'));
      expect(details.getByText('Platform')).toBeVisible();
      expect(details.getByText('Type')).toBeVisible();
      expect(details.getByText(PostCategory.IMAGE)).toBeVisible();
      expect(details.getAllByText('Provider card').length).toBeGreaterThan(0);
      expect(
        screen.queryByTestId('post-inspector-views'),
      ).not.toBeInTheDocument();
      // The page body already shows the numbers, so the inspector does not.
      expect(screen.queryByText('Views')).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: /^View on/ })).toHaveAttribute(
        'href',
        'https://x.com/genfeed/status/1',
      );
    });

    it('shows a listed post as on and hides it from the profile when turned off', async () => {
      const onHiddenFromProfileChange = vi.fn();
      render(
        <PostDetailSidebar
          {...baseProps}
          post={publishedPost}
          publishedPage={{ ...publishedPage, onHiddenFromProfileChange }}
        />,
      );

      const toggle = screen.getByRole('switch', {
        name: 'Show on my public Genfeed profile',
      });
      expect(toggle).toHaveAttribute('aria-checked', 'true');

      await userEvent.click(toggle);

      expect(onHiddenFromProfileChange).toHaveBeenCalledWith(true);
    });

    it('shows a hidden post as off and lists it again when turned on', async () => {
      const onHiddenFromProfileChange = vi.fn();
      render(
        <PostDetailSidebar
          {...baseProps}
          post={publishedPost}
          publishedPage={{
            ...publishedPage,
            isHiddenFromProfile: true,
            onHiddenFromProfileChange,
          }}
        />,
      );

      const toggle = screen.getByRole('switch', {
        name: 'Show on my public Genfeed profile',
      });
      expect(toggle).toHaveAttribute('aria-checked', 'false');

      await userEvent.click(toggle);

      expect(onHiddenFromProfileChange).toHaveBeenCalledWith(false);
    });

    it('offers the edit on the network only when one is available', () => {
      const { rerender } = render(
        <PostDetailSidebar
          {...baseProps}
          post={publishedPost}
          publishedPage={publishedPage}
        />,
      );
      expect(
        screen.queryByTestId('inspector-platform-edit'),
      ).not.toBeInTheDocument();

      rerender(
        <PostDetailSidebar
          {...baseProps}
          post={publishedPost}
          publishedPage={{
            ...publishedPage,
            platformEdit: {
              description: '<p>copy</p>',
              hasTitle: false,
              isTextEditable: true,
              label: '',
              onSave: vi.fn().mockResolvedValue(true),
              platformLabel: 'X',
            },
          }}
        />,
      );
      expect(screen.getByTestId('inspector-platform-edit')).toBeVisible();
    });

    it('does not offer the public profile switch for a draft on the provider', () => {
      render(
        <PostDetailSidebar
          {...baseProps}
          post={
            {
              category: PostCategory.ARTICLE,
              externalId: 'devto-1',
              id: 'post-3',
              ingredients: [],
              platform: CredentialPlatform.DEV_TO,
              status: PostStatus.DRAFT,
              targetExecutionState: TargetExecutionState.PUBLISHED,
              url: 'https://dev.to/genfeed/an-article-temp-slug-1',
            } as never
          }
          publishedPage={publishedPage}
        />,
      );

      expect(screen.getByTestId('post-published-details')).toBeVisible();
      expect(
        screen.queryByRole('switch', {
          name: 'Show on my public Genfeed profile',
        }),
      ).not.toBeInTheDocument();
    });

    it('does not offer the public profile switch once the network lost the post', () => {
      render(
        <PostDetailSidebar
          {...baseProps}
          post={
            {
              category: PostCategory.IMAGE,
              externalId: 'ig-1',
              id: 'post-4',
              ingredients: [],
              platform: CredentialPlatform.INSTAGRAM,
              removedFromPlatformAt: '2026-12-24T12:00:00.000Z',
              status: PostStatus.PUBLIC,
              targetExecutionState: TargetExecutionState.PUBLISHED,
            } as never
          }
          publishedPage={publishedPage}
        />,
      );

      expect(screen.getByTestId('post-published-details')).toBeVisible();
      expect(
        screen.queryByRole('switch', {
          name: 'Show on my public Genfeed profile',
        }),
      ).not.toBeInTheDocument();
    });

    it('keeps the section tabs for a post that is not published yet', () => {
      render(
        <PostDetailSidebar
          {...baseProps}
          post={
            {
              id: 'post-2',
              platform: CredentialPlatform.TWITTER,
              status: PostStatus.DRAFT,
            } as never
          }
          publishedPage={publishedPage}
        />,
      );

      expect(screen.getByTestId('post-inspector-views')).toBeVisible();
      expect(
        screen.queryByTestId('post-published-details'),
      ).not.toBeInTheDocument();
    });
  });

  it('only offers the TikTok app publishing handoff for TikTok videos', () => {
    const onPublishViaTikTokApp = vi.fn();
    const { rerender } = render(
      <PostDetailSidebar
        {...baseProps}
        post={
          {
            category: PostCategory.VIDEO,
            id: 'post-1',
            ingredients: [{ id: 'video-1' }],
            platform: CredentialPlatform.TIKTOK,
            status: PostStatus.DRAFT,
          } as never
        }
        onPublishNow={vi.fn()}
        onPublishViaTikTokApp={onPublishViaTikTokApp}
      />,
    );

    openSchedule();
    expect(
      screen.getByRole('button', {
        name: 'More TikTok publishing options',
      }),
    ).toBeVisible();

    rerender(
      <PostDetailSidebar
        {...baseProps}
        post={
          {
            category: PostCategory.IMAGE,
            id: 'post-2',
            ingredients: [{ id: 'image-1' }],
            platform: CredentialPlatform.TIKTOK,
            status: PostStatus.DRAFT,
          } as never
        }
        onPublishNow={vi.fn()}
        onPublishViaTikTokApp={onPublishViaTikTokApp}
      />,
    );

    expect(
      screen.queryByRole('button', {
        name: 'More TikTok publishing options',
      }),
    ).not.toBeInTheDocument();
  });

  it('opens a published ingredient in the lightbox when its tile is clicked', async () => {
    render(
      <PostDetailSidebar
        {...baseProps}
        post={
          {
            id: 'post-1',
            ingredients: [
              { category: IngredientCategory.IMAGE, id: 'image-1' },
              { category: IngredientCategory.IMAGE, id: 'image-2' },
            ],
            platform: CredentialPlatform.INSTAGRAM,
            status: PostStatus.PUBLIC,
            targetExecutionState: TargetExecutionState.PUBLISHED,
          } as never
        }
      />,
    );

    expect(screen.queryByTestId('lightbox')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Details' }));
    await userEvent.click(screen.getByRole('button', { name: /Ingredients/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Tile image-2' }));

    expect(screen.getByTestId('lightbox')).toHaveTextContent(
      '2 items, opened at 1',
    );
  });
});
