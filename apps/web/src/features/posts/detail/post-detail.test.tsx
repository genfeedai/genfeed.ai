import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import {
  BreadcrumbLeafProvider,
  useBreadcrumbLeaf,
} from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import {
  PageScope,
  Platform,
  PostCategory,
  PostStatus,
} from '@genfeedai/contracts';
import { TIKTOK_DELIVERY_MODE_APP } from '@genfeedai/contracts/api-types/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PostDetail from '@/features/posts/detail/post-detail';
import type { PostSidebarPublishedPage } from '@/props/components/post-detail-sidebar.props';
import type { TargetPreviewProps } from '@/props/ui/previews.props';
import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/features/posts/detail/components/PublishedPostPerformance', () => ({
  default: () => (
    <section aria-label="Performance">Measured performance</section>
  ),
}));

const viewer = vi.hoisted(() => ({ memberRole: 'creator' }));
vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  useOptionalUser: () => viewer,
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

const mockUsePostDetail = vi.fn();

vi.mock('@/features/posts/hooks/use-post-detail/use-post-detail', () => ({
  usePostDetail: (...args: unknown[]) => mockUsePostDetail(...args),
}));

const mockFailedTargets = vi.fn();
const mockRetryTarget = vi.fn();

vi.mock(
  '@/features/posts/hooks/use-post-detail/use-post-detail-failed-targets',
  () => ({
    usePostDetailFailedTargets: () => ({
      failedTargets: mockFailedTargets(),
      retryingTargetId: null,
      retryTarget: mockRetryTarget,
    }),
  }),
);

vi.mock('@genfeedai/hooks/navigation/use-settings-href', () => ({
  useSettingsModalHref: () => (pageId: string) =>
    `?settings=${encodeURIComponent(pageId)}`,
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => path }),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    usePostRemixModal: () => ({ openPostRemixModal: vi.fn() }),
    usePostRepurposeModal: () => ({ openPostRepurposeModal: vi.fn() }),
    usePostTranslateModal: () => ({ openPostTranslateModal: vi.fn() }),
  }),
);

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('@/features/posts/detail/components/PostDetailHeader', () => ({
  default: ({
    headingLevel,
    isPublishBlocked,
    onPublishNow,
  }: {
    headingLevel?: 1 | 2;
    isPublishBlocked?: boolean;
    onPublishNow?: () => void;
  }) => (
    <div data-testid="post-header" data-heading-level={headingLevel}>
      <button disabled={isPublishBlocked} onClick={onPublishNow} type="button">
        Publish now
      </button>
    </div>
  ),
}));

vi.mock('@/features/posts/detail/components/PostDetailPostList', () => ({
  default: () => <div data-testid="post-content" />,
}));
vi.mock(
  '@/features/posts/components/composer-actions/PostComposerActions',
  () => ({
    default: () => null,
  }),
);
vi.mock('@/components/editors/LazyRichTextEditor', () => ({
  default: ({
    onChange,
    placeholder,
    value,
  }: {
    onChange: (value: string) => void;
    placeholder?: string;
    value: string;
  }) => (
    <textarea
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      value={value}
    />
  ),
}));

vi.mock(
  '@/features/posts/components/posts/post-detail-sidebar/PostDetailSidebar',
  () => ({
    default: ({
      connectChannelHref,
      headerAction,
      onTikTokReadinessChange,
      preview,
      publishedPage,
    }: {
      connectChannelHref?: string;
      headerAction?: ReactNode;
      onTikTokReadinessChange?: (isReady: boolean) => void;
      preview?: ReactNode;
      publishedPage?: PostSidebarPublishedPage;
    }) => (
      <div data-testid="post-sidebar">
        {headerAction}
        <a href={connectChannelHref}>Connect a channel</a>
        {preview}
        {publishedPage ? (
          <>
            <span data-testid="published-page-hidden">
              {String(publishedPage.isHiddenFromProfile)}
            </span>
            <span data-testid="published-page-edit">
              {publishedPage.platformEdit?.platformLabel ?? 'no edit'}
            </span>
            <button
              onClick={() => publishedPage.onHiddenFromProfileChange(true)}
              type="button"
            >
              Hide from profile
            </button>
          </>
        ) : null}
        <button onClick={() => onTikTokReadinessChange?.(true)} type="button">
          Report TikTok ready
        </button>
      </div>
    ),
  }),
);

vi.mock(
  '@/features/posts/components/posts/engagement-preview/EngagementPreview',
  () => ({
    default: () => <div data-testid="engagement-preview" />,
  }),
);

vi.mock('@/components/previews/TargetPreview', () => ({
  default: ({ presentation, release, replies }: TargetPreviewProps) => (
    <div
      data-testid="target-preview"
      data-content={release.baseContent}
      data-first-comment={release.attachments?.[0]?.body}
      data-presentation={presentation}
      data-replies={JSON.stringify(replies?.map((reply) => reply.caption))}
    />
  ),
}));
vi.mock('@/components/previews/use-link-previews', () => ({
  useLinkPreviews: () => ({}),
}));

function buildPost(overrides: Partial<IPost> = {}): IPost {
  return {
    description: 'copy',
    id: 'post-1',
    isDeleted: false,
    label: 'My post',
    status: PostStatus.DRAFT,
    ...overrides,
  } as unknown as IPost;
}

function buildHookData(overrides: Record<string, unknown> = {}) {
  return {
    analyticsStats: [],
    autoSaveRefs: {
      currentDescriptions: { current: new Map<string, string>() },
      currentLabels: { current: new Map<string, string>() },
      lastSavedDescriptions: { current: new Map<string, string>() },
      lastSavedLabels: { current: new Map<string, string>() },
      timeouts: { current: new Map<string, NodeJS.Timeout>() },
    },
    canAddFirstComment: false,
    canAddThread: false,
    carouselValidation: { errors: [], valid: true },
    childDescriptions: new Map<string, string>(),
    credential: null,
    descriptionDraft: 'copy',
    dragOverDividerIndex: null,
    draggedPostId: null,
    enhancingAction: null,
    enhancingPostId: null,
    error: null,
    firstCommentPost: null,
    focusedPostId: null,
    getPostsService: vi.fn(),
    handleAddThreadPosts: vi.fn(),
    handleAddReply: vi.fn(),
    handleDraftThread: vi.fn(),
    handleSetGrokQuestion: vi.fn(),
    handleContentSave: vi.fn(),
    handleDeleteChild: vi.fn(),
    handleDeletePost: vi.fn(),
    handleAnswerLiveCheck: vi.fn(),
    handleEditOnPlatform: vi.fn(),
    handleDragEnd: vi.fn(),
    handleDragStart: vi.fn(),
    handleDrop: vi.fn(),
    handleExpandToThread: vi.fn(),
    handleGenerateIllustration: vi.fn(),
    handlePerTweetEnhance: vi.fn(),
    handleQuickAction: vi.fn(),
    handleScheduleSave: vi.fn(),
    handlePublishNow: vi.fn(),
    handleRetryPublish: vi.fn(),
    handlePublishViaTikTokApp: vi.fn(),
    handleSelectMedia: vi.fn(),
    handleToggleFirstComment: vi.fn(),
    handleToggleGrokFeedback: vi.fn(),
    handleUpdateChild: vi.fn(),
    hasChildren: false,
    hasFirstComment: false,
    isContentDirty: false,
    isExpandingToThread: false,
    isLastChildGrokTweet: false,
    isLoading: false,
    isPublished: false,
    isSavingDescription: false,
    isSavingIngredients: false,
    isSavingSchedule: false,
    isScheduleDirty: false,
    isTogglingFirstComment: false,
    isTogglingGrok: false,
    labelDraft: 'My post',
    notificationsService: { error: vi.fn(), success: vi.fn() },
    performAutoSaveForPost: vi.fn(),
    post: buildPost(),
    publishedDisplay: '',
    refreshPost: vi.fn(),
    scheduleDraft: null,
    selectedIngredients: [],
    setChildDescription: vi.fn(),
    setDescriptionDraft: vi.fn(),
    setDragOverDividerIndex: vi.fn(),
    setFocusedPostId: vi.fn(),
    setLabelDraft: vi.fn(),
    setScheduleDraft: vi.fn(),
    setViewMode: vi.fn(),
    sortedChildren: [],
    viewMode: 'edit',
    ...overrides,
  };
}

function SidebarProbe() {
  const sidebar = useContextSidebar();
  return (
    <div>
      <output data-testid="sidebar-selection">
        {sidebar?.selection?.id ?? 'none'}
      </output>
      <output data-testid="sidebar-open">{String(sidebar?.isOpen)}</output>
      <button type="button" onClick={sidebar?.close}>
        Close inspector
      </button>
      <button type="button" onClick={sidebar?.reveal}>
        Reveal inspector
      </button>
    </div>
  );
}

function RegisteredTitle() {
  const title = useBreadcrumbLeaf();
  return (
    <output data-testid="registered-title">{title?.label ?? 'Post'}</output>
  );
}

describe('PostDetail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFailedTargets.mockReturnValue([]);
    mockUsePostDetail.mockReturnValue(buildHookData());
  });

  it.each([
    ['My title', 'My caption', 'My title'],
    ['  ', '<p>My caption</p>', 'My caption'],
    ['', '<p></p>', 'Post'],
  ])(
    'publishes the title or plain post text for %j',
    (label, description, expected) => {
      mockUsePostDetail.mockReturnValue(
        buildHookData({ post: buildPost({ label, description }) }),
      );
      render(
        <BreadcrumbLeafProvider>
          <PostDetail postId="post-1" scope={PageScope.PUBLISHING} />
          <RegisteredTitle />
        </BreadcrumbLeafProvider>,
      );
      expect(screen.getByTestId('registered-title')).toHaveTextContent(
        expected,
      );
    },
  );

  it('passes the text from the inline composer to the reply handler', async () => {
    const user = userEvent.setup();
    const handleAddReply = vi.fn().mockResolvedValue(undefined);
    mockUsePostDetail.mockReturnValue(
      buildHookData({ canAddThread: true, handleAddReply }),
    );
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);
    await user.type(
      within(
        screen.getByRole('group', { name: 'Next post in the thread' }),
      ).getByRole('textbox'),
      'My reply',
    );
    await user.click(screen.getByRole('button', { name: /Add reply/ }));
    expect(handleAddReply).toHaveBeenCalledWith('My reply');
  });

  it('shows a failed channel of the release on the page that published, and retries it', async () => {
    mockFailedTargets.mockReturnValue([
      {
        id: 'x-post',
        message: 'Your monthly spend cap has been reached.',
        platform: 'twitter',
      },
    ]);
    mockUsePostDetail.mockReturnValue(
      buildHookData({
        isPublished: true,
        post: buildPost({
          groupId: 'release-1',
          status: PostStatus.PUBLIC,
        }),
      }),
    );

    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(
      screen.getByText('Your monthly spend cap has been reached.'),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Retry publish' }),
    );
    expect(mockRetryTarget).toHaveBeenCalledWith('x-post');
  });

  it('renders the header, content and sidebar for a loaded post', () => {
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(screen.getByTestId('post-header')).toBeInTheDocument();
    expect(screen.getByTestId('post-content')).toBeInTheDocument();
    expect(screen.getByTestId('post-sidebar')).toBeInTheDocument();
  });

  it('renders the layout-true skeleton, with no loading heading, while the post loads', () => {
    mockUsePostDetail.mockReturnValue(
      buildHookData({ isLoading: true, post: null }),
    );

    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(screen.getByTestId('post-detail-skeleton')).toBeInTheDocument();
    expect(screen.queryByText('Loading post…')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(screen.queryByTestId('post-header')).not.toBeInTheDocument();
    expect(screen.queryByTestId('post-content')).not.toBeInTheDocument();
  });

  it('offers a retry and a way back when the post fails to load', async () => {
    const refreshPost = vi.fn();
    mockUsePostDetail.mockReturnValue(
      buildHookData({ error: 'Boom', post: null, refreshPost }),
    );

    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(screen.getByText("Couldn't load this post")).toBeInTheDocument();
    expect(screen.queryByText('Boom')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to posts' })).toHaveAttribute(
      'href',
      '/publishing/posts',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(refreshPost).toHaveBeenCalledTimes(1);
  });

  it('says a missing post is not available, with no retry', () => {
    mockUsePostDetail.mockReturnValue(buildHookData({ post: null }));

    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(screen.getByText("This post isn't available")).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Try again' }),
    ).not.toBeInTheDocument();
  });

  it('links a missing admin post back to the admin content list', () => {
    mockUsePostDetail.mockReturnValue(buildHookData({ post: null }));

    render(<PostDetail postId="post-1" scope={PageScope.SUPERADMIN} />);

    expect(screen.getByRole('link', { name: 'Back to posts' })).toHaveAttribute(
      'href',
      '/admin/content/posts',
    );
  });

  it('links a missing publishing post back to the publishing posts list', () => {
    mockUsePostDetail.mockReturnValue(buildHookData({ post: null }));

    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(screen.getByRole('link', { name: 'Back to posts' })).toHaveAttribute(
      'href',
      '/publishing/posts',
    );
  });

  it('warns when the post failed to publish', () => {
    mockUsePostDetail.mockReturnValue(
      buildHookData({ post: buildPost({ status: PostStatus.FAILED }) }),
    );

    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(
      screen.getByText('This post failed to publish.'),
    ).toBeInTheDocument();
  });

  describe('retrying a failed TikTok video', () => {
    const failedTikTok = (targetSettings: Record<string, unknown> = {}) =>
      buildPost({
        category: PostCategory.VIDEO,
        ingredients: [{ id: 'video-1' }] as never,
        platform: Platform.TIKTOK,
        status: PostStatus.FAILED,
        targetSettings,
      });

    it('asks how to send it when Inbox delivery is not recorded', async () => {
      const handleRetryPublish = vi.fn();
      mockUsePostDetail.mockReturnValue(
        buildHookData({ handleRetryPublish, post: failedTikTok() }),
      );
      render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

      await userEvent.click(
        screen.getByRole('button', { name: 'Retry publish' }),
      );
      expect(handleRetryPublish).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole('button', { name: /^Publish/ }));

      expect(handleRetryPublish).toHaveBeenCalledTimes(1);
    });

    it('delivers to the Inbox when that is chosen', async () => {
      const handlePublishViaTikTokApp = vi.fn();
      mockUsePostDetail.mockReturnValue(
        buildHookData({ handlePublishViaTikTokApp, post: failedTikTok() }),
      );
      render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);
      await userEvent.click(
        screen.getByRole('button', { name: 'Report TikTok ready' }),
      );

      await userEvent.click(
        screen.getByRole('button', { name: 'Retry publish' }),
      );
      await userEvent.click(screen.getByRole('button', { name: /^Deliver/ }));

      expect(handlePublishViaTikTokApp).toHaveBeenCalledTimes(1);
    });

    it('retries without asking when the post recorded Inbox delivery', async () => {
      const handleRetryPublish = vi.fn();
      mockUsePostDetail.mockReturnValue(
        buildHookData({
          handleRetryPublish,
          post: failedTikTok({ deliveryMode: TIKTOK_DELIVERY_MODE_APP }),
        }),
      );
      render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

      await userEvent.click(
        screen.getByRole('button', { name: 'Retry publish' }),
      );

      expect(handleRetryPublish).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('does not warn for a healthy post', () => {
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(
      screen.queryByText('This post failed to publish.'),
    ).not.toBeInTheDocument();
  });

  it('applies the page container only for the page presentation', () => {
    const { container } = render(
      <PostDetail postId="post-1" scope={PageScope.PUBLISHING} />,
    );

    expect(container.querySelector('.container')).not.toBeNull();
    expect(screen.getByTestId('post-header')).toHaveAttribute(
      'data-heading-level',
      '1',
    );
  });

  it('renders only the compact detail in the sidebar presentation', () => {
    mockUsePostDetail.mockReturnValue(
      buildHookData({
        post: buildPost({
          platform: Platform.TWITTER,
          status: PostStatus.FAILED,
        }),
      }),
    );

    render(
      <ContextSidebarProvider>
        <ContextSidebarOutlet testId="inspector-outlet" />
        <PostDetail
          postId="post-1"
          scope={PageScope.PUBLISHING}
          presentation="sidebar"
        />
        <SidebarProbe />
      </ContextSidebarProvider>,
    );

    const inspector = screen.getByTestId('inspector-outlet');
    expect(within(inspector).getByTestId('post-sidebar')).toBeInTheDocument();
    expect(
      within(inspector).getByText('This post failed to publish.'),
    ).toBeInTheDocument();
    expect(
      within(inspector).getByRole('link', { name: 'Open editor' }),
    ).toHaveAttribute('href', '/publishing/posts/post-1');
    expect(screen.queryByTestId('post-header')).not.toBeInTheDocument();
    expect(screen.queryByTestId('post-content')).not.toBeInTheDocument();
    expect(screen.getByTestId('sidebar-selection')).toHaveTextContent('post-1');
    // A flat preview in the narrow panel, not the full platform mock.
    expect(within(inspector).getByTestId('target-preview')).toHaveAttribute(
      'data-presentation',
      'compact',
    );
  });

  it('drops the preview from the sidebar once the post is published', () => {
    mockUsePostDetail.mockReturnValue(
      buildHookData({
        isPublished: true,
        post: buildPost({
          platform: Platform.TWITTER,
          publicationDate: '2026-03-10T10:00:00.000Z',
          status: PostStatus.PUBLIC,
        }),
      }),
    );

    render(
      <ContextSidebarProvider>
        <ContextSidebarOutlet testId="inspector-outlet" />
        <PostDetail
          postId="post-1"
          scope={PageScope.PUBLISHING}
          presentation="sidebar"
        />
        <SidebarProbe />
      </ContextSidebarProvider>,
    );

    const inspector = screen.getByTestId('inspector-outlet');
    expect(within(inspector).getByTestId('post-sidebar')).toBeInTheDocument();
    expect(within(inspector).queryByTestId('target-preview')).toBeNull();
  });

  it('dismisses the sidebar when its post has been deleted', () => {
    let open = true;
    render(
      <ContextSidebarProvider>
        <PostDetail
          onClose={() => {
            open = false;
          }}
          postId="post-1"
          scope={PageScope.PUBLISHING}
          presentation="sidebar"
        />
      </ContextSidebarProvider>,
    );
    expect(open).toBe(true);
    mockUsePostDetail.mock.lastCall?.[0].onDeleted?.();
    expect(open).toBe(false);
  });

  it('reports the sidebar close to the page', async () => {
    const onClose = vi.fn();

    render(
      <ContextSidebarProvider>
        <ContextSidebarOutlet testId="inspector-outlet" />
        <PostDetail
          onClose={onClose}
          postId="post-1"
          scope={PageScope.PUBLISHING}
          presentation="sidebar"
        />
        <SidebarProbe />
      </ContextSidebarProvider>,
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Close inspector' }),
    );

    expect(onClose).toHaveBeenCalledOnce();
  });

  it('shows the not-found message in the sidebar presentation', () => {
    mockUsePostDetail.mockReturnValue(buildHookData({ post: null }));

    render(
      <ContextSidebarProvider>
        <ContextSidebarOutlet testId="inspector-outlet" />
        <PostDetail
          postId="post-1"
          scope={PageScope.PUBLISHING}
          presentation="sidebar"
        />
      </ContextSidebarProvider>,
    );

    expect(
      within(screen.getByTestId('inspector-outlet')).getByText(
        'Post not found',
      ),
    ).toBeInTheDocument();
  });

  it('hands the sidebar to the host when a context renderer is provided', () => {
    const renderContextSidebar = vi.fn((sidebar: ReactNode, label: string) => (
      <div data-testid="context-host" data-label={label}>
        {sidebar}
      </div>
    ));

    render(
      <PostDetail
        postId="post-1"
        scope={PageScope.PUBLISHING}
        renderContextSidebar={renderContextSidebar}
      />,
    );

    expect(screen.getByTestId('context-host')).toHaveAttribute(
      'data-label',
      'My post',
    );
    expect(screen.getAllByTestId('post-sidebar')).toHaveLength(1);
  });

  it('falls back to an untitled context label when no label exists', () => {
    mockUsePostDetail.mockReturnValue(
      buildHookData({ labelDraft: '', post: buildPost({ label: '' }) }),
    );
    const renderContextSidebar = vi.fn((sidebar: ReactNode, label: string) => (
      <div data-testid="context-host" data-label={label}>
        {sidebar}
      </div>
    ));

    render(
      <PostDetail
        postId="post-1"
        scope={PageScope.PUBLISHING}
        renderContextSidebar={renderContextSidebar}
      />,
    );

    expect(screen.getByTestId('context-host')).toHaveAttribute(
      'data-label',
      'Untitled post',
    );
  });

  it('hides the engagement preview once the post is published', () => {
    mockUsePostDetail.mockReturnValue(buildHookData({ isPublished: true }));

    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(screen.queryByTestId('engagement-preview')).not.toBeInTheDocument();
  });

  it('does not render a live preview when the post has no resolved platform', () => {
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(screen.queryByTestId('target-preview')).not.toBeInTheDocument();
  });

  it('renders a live preview once the post has a resolved platform', () => {
    mockUsePostDetail.mockReturnValue(
      buildHookData({
        post: buildPost({ platform: Platform.TWITTER }),
      }),
    );

    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(screen.getByTestId('target-preview')).toBeInTheDocument();
  });
});

describe('PostDetail publish', () => {
  it('sends one publish for two clicks while the description save is pending', async () => {
    const user = userEvent.setup();
    let finishSave: () => void = () => {};
    const handlePublishNow = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishSave = resolve;
        }),
    );
    const handleContentSave = vi.fn();
    mockUsePostDetail.mockReturnValue(
      buildHookData({ handleContentSave, handlePublishNow }),
    );
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    await user.click(screen.getByRole('button', { name: 'Publish now' }));
    await user.click(screen.getByRole('button', { name: 'Publish now' }));
    finishSave();
    await vi.waitFor(() => expect(handlePublishNow.mock.calls).toHaveLength(1));

    expect(handleContentSave).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Publish now' }));
    await vi.waitFor(() => expect(handlePublishNow.mock.calls).toHaveLength(2));
  });

  it.each([
    ['creator', true],
    ['user', false],
  ])(
    'lets a %s publish a post that waits for approval: %s',
    (role, canPublish) => {
      viewer.memberRole = role;
      const data = buildHookData();
      mockUsePostDetail.mockReturnValue({
        ...data,
        post: { ...data.post, reviewItemId: 'review-1' },
      });
      render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);
      viewer.memberRole = 'creator';

      const button = screen.getByRole('button', { name: 'Publish now' });
      expect(button.hasAttribute('disabled')).toBe(!canPublish);
    },
  );

  it('hands the publish-blocked state to the header', () => {
    mockUsePostDetail.mockReturnValue(
      buildHookData({ isPublishBlocked: true }),
    );
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(screen.getByRole('button', { name: 'Publish now' })).toBeDisabled();
  });
});

describe('PostDetail standalone composer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUsePostDetail.mockReturnValue(
      buildHookData({
        post: buildPost({ platform: Platform.TWITTER }),
      }),
    );
  });

  it('portals metadata and the thread preview into the shell inspector', () => {
    render(
      <ContextSidebarProvider>
        <PostDetail postId="post-1" scope={PageScope.PUBLISHING} />
        <ContextSidebarOutlet testId="inspector-outlet" />
        <SidebarProbe />
      </ContextSidebarProvider>,
    );

    const inspector = screen.getByTestId('inspector-outlet');
    expect(within(inspector).getByTestId('post-sidebar')).toBeInTheDocument();
    expect(within(inspector).getByTestId('target-preview')).toBeInTheDocument();
    expect(
      within(
        screen.getByRole('region', { name: 'Post composer' }),
      ).queryByTestId('target-preview'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Preview' }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('sidebar-selection')).toHaveTextContent('post-1');
    expect(screen.getByTestId('sidebar-open')).toHaveTextContent('true');
  });

  it('closes and reveals the same inspector without losing the post selection', async () => {
    const user = userEvent.setup();
    render(
      <ContextSidebarProvider>
        <PostDetail postId="post-1" scope={PageScope.PUBLISHING} />
        <ContextSidebarOutlet testId="inspector-outlet" />
        <SidebarProbe />
      </ContextSidebarProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Close inspector' }));
    expect(screen.getByTestId('sidebar-open')).toHaveTextContent('false');
    expect(screen.getByTestId('sidebar-selection')).toHaveTextContent('post-1');
    await user.click(screen.getByRole('button', { name: 'Reveal inspector' }));
    expect(screen.getByTestId('sidebar-open')).toHaveTextContent('true');
  });

  it('unregisters the inspector when the post route unmounts', () => {
    const { rerender } = render(
      <ContextSidebarProvider>
        <PostDetail postId="post-1" scope={PageScope.PUBLISHING} />
        <ContextSidebarOutlet testId="inspector-outlet" />
        <SidebarProbe />
      </ContextSidebarProvider>,
    );
    rerender(
      <ContextSidebarProvider>
        <ContextSidebarOutlet testId="inspector-outlet" />
        <SidebarProbe />
      </ContextSidebarProvider>,
    );
    expect(screen.getByTestId('sidebar-selection')).toHaveTextContent('none');
    expect(
      within(screen.getByTestId('inspector-outlet')).queryByTestId(
        'post-sidebar',
      ),
    ).not.toBeInTheDocument();
  });

  it('shows a published post as its live thread in the content, not the sidebar, without enabling edits', () => {
    const hookData = buildHookData({
      isPublished: true,
      post: buildPost({
        platform: Platform.TWITTER,
        status: PostStatus.PUBLIC,
      }),
      viewMode: 'preview',
    });
    mockUsePostDetail.mockReturnValue(hookData);
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(
      within(screen.getByTestId('post-detail-published')).getByTestId(
        'target-preview',
      ),
    ).toBeVisible();
    expect(screen.queryByTestId('post-content')).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId('post-sidebar')).queryByTestId(
        'target-preview',
      ),
    ).not.toBeInTheDocument();
    expect(hookData.setViewMode).not.toHaveBeenCalled();
    expect(hookData.handleContentSave).not.toHaveBeenCalled();
    expect(hookData.performAutoSaveForPost).not.toHaveBeenCalled();
  });

  it('nests the replies of a published post under it as comments, not as more post cards', () => {
    const reply = buildPost({
      description: '<p>Try it now: genfeed.ai</p>',
      id: 'reply-1',
    });
    mockUsePostDetail.mockReturnValue(
      buildHookData({
        isPublished: true,
        post: buildPost({
          platform: Platform.TWITTER,
          status: PostStatus.PUBLIC,
        }),
        sortedChildren: [reply],
        viewMode: 'preview',
      }),
    );
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    const published = within(screen.getByTestId('post-detail-published'));
    expect(published.getAllByTestId('target-preview')).toHaveLength(1);
    const comments = published.getByTestId('post-detail-comments');
    expect(within(comments).getAllByTestId('post-detail-comment')).toHaveLength(
      1,
    );
    expect(comments).toHaveTextContent('Try it now: genfeed.ai');
  });

  it('labels the first comment of a published post and leaves out empty replies', () => {
    const firstComment = buildPost({
      description: '<p>#closeup #glam</p>',
      id: 'comment-1',
    });
    const empty = buildPost({ description: '<p></p>', id: 'reply-1' });
    mockUsePostDetail.mockReturnValue(
      buildHookData({
        canAddFirstComment: true,
        firstCommentPost: firstComment,
        isPublished: true,
        post: buildPost({
          platform: Platform.INSTAGRAM,
          status: PostStatus.PUBLIC,
        }),
        sortedChildren: [firstComment, empty],
        viewMode: 'preview',
      }),
    );
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    const rows = screen.getAllByTestId('post-detail-comment');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('First comment');
    expect(rows[0]).toHaveTextContent('#closeup #glam');
  });

  it('shows a published post without comments as the post alone', () => {
    mockUsePostDetail.mockReturnValue(
      buildHookData({
        isPublished: true,
        post: buildPost({
          platform: Platform.TWITTER,
          status: PostStatus.PUBLIC,
        }),
        viewMode: 'preview',
      }),
    );
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(
      screen.queryByTestId('post-detail-comments'),
    ).not.toBeInTheDocument();
  });

  it('keeps the profile switch and network edit out of a published post body and hands them to the sidebar', async () => {
    const patch = vi.fn().mockResolvedValue(undefined);
    mockUsePostDetail.mockReturnValue(
      buildHookData({
        getPostsService: vi.fn().mockResolvedValue({ patch }),
        isPublished: true,
        post: buildPost({
          externalId: 'x-1',
          isHiddenFromProfile: false,
          platform: Platform.LINKEDIN,
          status: PostStatus.PUBLIC,
        }),
        viewMode: 'preview',
      }),
    );
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    const body = within(screen.getByTestId('post-detail-published'));
    expect(body.queryByRole('switch')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('post-detail-platform-edit'),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('published-page-edit')).toHaveTextContent(
      'LinkedIn',
    );
    expect(screen.getByTestId('published-page-hidden')).toHaveTextContent(
      'false',
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Hide from profile' }),
    );

    expect(patch).toHaveBeenCalledWith('post-1', { isHiddenFromProfile: true });
  });

  it('opens the Settings modal from the sidebar connect-a-channel link', () => {
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(
      screen.getByRole('link', { name: 'Connect a channel' }),
    ).toHaveAttribute('href', '?settings=brand%2Faccounts');
  });

  it('does not hand the sidebar a published page for a draft', () => {
    mockUsePostDetail.mockReturnValue(buildHookData());
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);

    expect(
      screen.queryByTestId('published-page-hidden'),
    ).not.toBeInTheDocument();
  });

  it('previews the current parent and child drafts, including intentionally cleared text', () => {
    mockUsePostDetail.mockReturnValue(
      buildHookData({
        childDescriptions: new Map([['reply-1', 'Updated reply']]),
        descriptionDraft: '',
        post: buildPost({
          description: 'Old body',
          platform: Platform.TWITTER,
        }),
        sortedChildren: [
          buildPost({ description: 'Old reply', id: 'reply-1' }),
        ],
      }),
    );
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);
    const previews = within(screen.getByTestId('post-sidebar')).getAllByTestId(
      'target-preview',
    );
    expect(previews).toHaveLength(1);
    expect(previews[0]).toHaveAttribute('data-content', '');
    expect(previews[0]).toHaveAttribute('data-replies', '["Updated reply"]');
  });

  it('shows a first comment under the post as a comment, never as a second post', () => {
    const firstComment = buildPost({
      description: '<p>#closeup #glam #beauty</p>',
      id: 'comment-1',
      label: 'My post comment',
    });
    mockUsePostDetail.mockReturnValue(
      buildHookData({
        firstCommentPost: firstComment,
        post: buildPost({ platform: Platform.INSTAGRAM }),
        sortedChildren: [firstComment],
      }),
    );
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);
    const sidebar = within(screen.getByTestId('post-sidebar'));
    const preview = sidebar.getByTestId('target-preview');
    expect(preview).toHaveAttribute(
      'data-first-comment',
      '#closeup #glam #beauty',
    );
    expect(preview).toHaveAttribute('data-replies', '[]');
  });

  it('keeps unresolved platform state inside the inspector preview', () => {
    mockUsePostDetail.mockReturnValue(buildHookData());
    render(<PostDetail postId="post-1" scope={PageScope.PUBLISHING} />);
    expect(
      within(screen.getByTestId('post-sidebar')).getByText(
        'Choose a platform to preview this post.',
      ),
    ).toBeVisible();
  });

  it('preserves custom sidebar hosts in embedded pages', () => {
    render(
      <PostDetail
        postId="post-1"
        scope={PageScope.PUBLISHING}
        renderContextSidebar={(sidebar) => (
          <aside aria-label="Embedded details">{sidebar}</aside>
        )}
      />,
    );
    expect(
      within(
        screen.getByRole('complementary', { name: 'Embedded details' }),
      ).getByTestId('target-preview'),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Preview' }),
    ).not.toBeInTheDocument();
  });
});
