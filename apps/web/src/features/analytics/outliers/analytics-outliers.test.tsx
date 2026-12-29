import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { AnalyticsProvider } from '@contexts/analytics/analytics-context';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import AnalyticsOutliers from '@/features/analytics/outliers/analytics-outliers';
import '@testing-library/jest-dom/vitest';
import type { Platform, PostRepurposeMode } from '@genfeedai/contracts';
import type { ModalPostRepurposeProps } from '@genfeedai/props/modals/modal-post-repurpose.props';
import type { QueryClient } from '@tanstack/react-query';
import {
  fireEvent,
  render as renderView,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getService: vi.fn(),
  getSnapshot: vi.fn(),
  listSnapshotPosts: vi.fn(),
  listPosts: vi.fn(),
  href: vi.fn((path: string) => `/org/brand${path}`),
  openRemix: vi.fn(),
  openPostRepurposeModal: vi.fn(),
  repurpose: vi.fn(),
  saveAsPost: vi.fn(),
  notifySuccess: vi.fn(),
  notifyError: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  searchParams: new URLSearchParams(),
  organizationId: 'org-1',
  brandId: 'brand-1' as string | undefined,
  pageScope: 'brand' as 'brand' | 'org',
  scope: {
    brandId: 'brand-1' as string | undefined,
    isReady: true,
    organizationId: 'org-1',
    pageScope: 'brand',
  },
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getService,
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  isCollectionFetchReady: () => true,
  toBrandListParams: ({ brandId }: { brandId?: string }) =>
    brandId ? { brandId } : {},
  useCollectionScope: () => ({ ...mocks.scope }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: mocks.href }),
}));

vi.mock('@/features/research/remix/DiscoveryRemixProvider', () => ({
  useOptionalDiscoveryRemix: () => ({ openRemix: mocks.openRemix }),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    usePostRepurposeModal: () => ({
      openPostRepurposeModal: mocks.openPostRepurposeModal,
    }),
  }),
);

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: mocks.notifyError,
      success: mocks.notifySuccess,
    }),
  },
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/org/brand/analytics/outliers',
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => mocks.searchParams,
}));

// The picker itself is covered by its own tests; this stands in for it.
vi.mock('@/components/lazy/modal/LazyModal', () => ({
  LazyModalPostRepurpose: ({
    onClose,
    onSubmit,
    source,
  }: ModalPostRepurposeProps) => (
    <div
      aria-label="repurpose picker"
      data-from={source.platform ?? ''}
      data-source-id={source.id}
      data-to={source.initialPlatform ?? ''}
      role="dialog"
    >
      <button
        onClick={() =>
          void onSubmit(
            'linkedin' as Platform,
            'deterministic' as PostRepurposeMode,
          ).catch(() => undefined)
        }
        type="button"
      >
        submit
      </button>
      <button onClick={onClose} type="button">
        close
      </button>
    </div>
  ),
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useLocale: () => 'en',
    useTranslations: (namespace: string) =>
      namespace === 'ui.listTotals'
        ? translateFromCatalog(namespace)
        : (key: string) => key,
  };
});

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: ComponentProps<'a'>) => (
    <a {...props} href={href}>
      {children}
    </a>
  ),
}));

let queryClient: QueryClient;

/** Every render shares one cache per test, as the app's provider does. */
function render(ui: ReactNode) {
  return renderView(ui, { wrapper: queryClientWrapper(queryClient) });
}

describe('AnalyticsOutliers', () => {
  beforeEach(() => {
    queryClient = createTestQueryClient();
    mocks.listPosts.mockReset();
    mocks.openRemix.mockReset();
    mocks.openPostRepurposeModal.mockReset();
    mocks.repurpose.mockReset();
    mocks.saveAsPost.mockReset();
    mocks.notifySuccess.mockReset();
    mocks.notifyError.mockReset();
    mocks.push.mockReset();
    mocks.replace.mockReset();
    mocks.searchParams = new URLSearchParams();
    mocks.scope.brandId = 'brand-1';
    mocks.getSnapshot.mockReset();
    mocks.listSnapshotPosts.mockReset();
    mocks.getSnapshot.mockResolvedValue({
      computedAt: '2026-01-01T00:00:00.000Z',
      medianViews: 30000,
      sampleSize: 20,
      status: 'ready',
      windowSize: 30,
    });
    mocks.listSnapshotPosts.mockResolvedValue([
      {
        exclusionReasons: [],
        id: 'sp1',
        isContributor: true,
        isPinnedUnknown: false,
        isPromotedUnknown: false,
        logicalPostId: 'internal-contributor',
        platform: 'instagram',
        contentType: 'reel',
        views: 1200,
      },
    ]);
    mocks.getService.mockResolvedValue({
      getSnapshot: mocks.getSnapshot,
      listPosts: mocks.listPosts,
      listSnapshotPosts: mocks.listSnapshotPosts,
      repurpose: mocks.repurpose,
      saveAsPost: mocks.saveAsPost,
    });
    mocks.brandId = 'brand-1';
    mocks.pageScope = 'brand';
  });

  it('ranks the breakout post first with ratio and remix/hook actions', async () => {
    mocks.listPosts.mockResolvedValue({
      docs: [
        {
          id: 'p1',
          logicalPostId: 'internal-id',
          contentType: 'video',
          platform: 'tiktok',
          views: 300000,
          medianViews: 30000,
          sampleSize: 20,
          outlierRatio: 10,
          outlierTier: 'breakout',
          postId: 'post-1',
          sourcePostId: null,
          baselineSnapshotId: 'snap-1',
          exclusionReasons: [],
        },
      ],
      total: 1,
    });

    render(
      <AnalyticsProvider>
        <AnalyticsOutliers />
      </AnalyticsProvider>,
    );

    await waitFor(() =>
      expect(screen.getByText('TikTok · Video')).toBeInTheDocument(),
    );
    expect(screen.getByText('10x').closest('[data-slot="badge"]')).toHaveClass(
      'text-success',
    );
    expect(
      screen.getByText('breakout').closest('[data-slot="badge"]'),
    ).toHaveClass('text-success');
    expect(
      screen.getByText('300.0k').closest('[data-slot="badge"]'),
    ).toHaveClass('text-info');
    expect(screen.getByText('1 post')).toBeInTheDocument();
    expect(screen.getByText('breakout')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'analyzeHook' })).toHaveAttribute(
      'href',
      '/org/brand/analytics/hooks?postId=post-1',
    );
    fireEvent.click(screen.getByRole('button', { name: 'remix' }));
    expect(mocks.openRemix).toHaveBeenCalledWith({
      kind: 'owned_post',
      postId: 'post-1',
    });
    expect(mocks.listPosts).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-1', limit: 20, page: 1 }),
      expect.any(AbortSignal),
    );
  });

  it('saves an own-account import, then repurposes the saved post', async () => {
    mocks.listPosts.mockResolvedValue({
      docs: [
        {
          accountType: 'credential',
          brandId: 'brand-1',
          id: 'p1',
          logicalPostId: 'internal-id',
          contentType: 'video',
          platform: 'instagram',
          views: 90000,
          outlierRatio: 6,
          outlierTier: 'outlier',
          postId: null,
          sourcePostId: 'source-post-1',
          baselineSnapshotId: 'snap-1',
          exclusionReasons: [],
        },
      ],
      total: 1,
    });
    mocks.saveAsPost.mockResolvedValue({
      ingredientIds: ['ingredient-1'],
      isCreated: true,
      postId: 'saved-post-1',
    });
    mocks.repurpose.mockResolvedValue({ id: 'draft-1' });

    render(
      <AnalyticsProvider>
        <AnalyticsOutliers />
      </AnalyticsProvider>,
    );

    await waitFor(() =>
      expect(screen.getByText('Instagram · Video')).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'repurpose' }));
    expect(mocks.openPostRepurposeModal).toHaveBeenCalledWith(
      {
        id: 'source-post-1',
        label: 'Instagram · Video',
        platform: 'instagram',
      },
      expect.any(Function),
    );
    // Opening the picker copies nothing; the save waits for a platform.
    expect(mocks.saveAsPost).not.toHaveBeenCalled();

    const onSubmit = mocks.openPostRepurposeModal.mock.calls[0][1];
    await onSubmit('linkedin', 'deterministic');

    expect(mocks.saveAsPost).toHaveBeenCalledWith('source-post-1', {
      brandId: 'brand-1',
    });
    expect(mocks.repurpose).toHaveBeenCalledWith('saved-post-1', {
      mode: 'deterministic',
      platform: 'linkedin',
    });
    expect(mocks.notifySuccess).toHaveBeenCalledWith('repurposeCreated');
    expect(mocks.push).toHaveBeenCalledWith(expect.stringContaining('draft-1'));
  });

  it('opens the repurpose picker from a breakout link with LinkedIn picked', async () => {
    mocks.listPosts.mockResolvedValue({ docs: [], total: 0 });
    mocks.searchParams = new URLSearchParams(
      'tier=breakout&repurposeSourcePostId=source-post-1&repurposeFrom=instagram&repurposeTo=linkedin',
    );
    mocks.saveAsPost.mockResolvedValue({
      ingredientIds: [],
      isCreated: true,
      postId: 'saved-post-1',
    });
    mocks.repurpose.mockResolvedValue({ id: 'draft-1' });

    render(
      <AnalyticsProvider>
        <AnalyticsOutliers />
      </AnalyticsProvider>,
    );

    const picker = screen.getByRole('dialog', { name: 'repurpose picker' });
    expect(picker).toHaveAttribute('data-source-id', 'source-post-1');
    expect(picker).toHaveAttribute('data-from', 'instagram');
    expect(picker).toHaveAttribute('data-to', 'linkedin');

    fireEvent.click(screen.getByRole('button', { name: 'submit' }));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        expect.stringContaining('draft-1'),
      ),
    );
    expect(mocks.saveAsPost).toHaveBeenCalledWith('source-post-1', {
      brandId: 'brand-1',
    });
    expect(mocks.repurpose).toHaveBeenCalledWith('saved-post-1', {
      mode: 'deterministic',
      platform: 'linkedin',
    });
    // The saved draft is where the user lands; closing keeps that navigation.
    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('drops the breakout link when the picker closes', () => {
    mocks.listPosts.mockResolvedValue({ docs: [], total: 0 });
    mocks.searchParams = new URLSearchParams(
      'tier=breakout&repurposePostId=post-1&repurposeTo=linkedin',
    );

    render(
      <AnalyticsProvider>
        <AnalyticsOutliers />
      </AnalyticsProvider>,
    );

    expect(
      screen.getByRole('dialog', { name: 'repurpose picker' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    // A refresh must not reopen the picker.
    expect(mocks.replace).toHaveBeenCalledWith(
      '/org/brand/analytics/outliers?tier=breakout',
    );
  });

  it('waits for the brand before opening an import from a breakout link', async () => {
    mocks.listPosts.mockResolvedValue({ docs: [], total: 0 });
    mocks.scope.brandId = undefined;
    mocks.searchParams = new URLSearchParams(
      'repurposeSourcePostId=source-post-1&repurposeTo=linkedin',
    );

    render(
      <AnalyticsProvider>
        <AnalyticsOutliers />
      </AnalyticsProvider>,
    );

    await screen.findByText('empty');
    expect(
      screen.queryByRole('dialog', { name: 'repurpose picker' }),
    ).not.toBeInTheDocument();
  });

  it('opens a Genfeed post from a breakout link and ignores an unknown channel', () => {
    mocks.listPosts.mockResolvedValue({ docs: [], total: 0 });
    mocks.searchParams = new URLSearchParams(
      'repurposePostId=post-1&repurposeTo=myspace',
    );

    render(
      <AnalyticsProvider>
        <AnalyticsOutliers />
      </AnalyticsProvider>,
    );

    const picker = screen.getByRole('dialog', { name: 'repurpose picker' });
    expect(picker).toHaveAttribute('data-source-id', 'post-1');
    expect(picker).toHaveAttribute('data-to', '');
  });

  it('shows why an import could not be saved', async () => {
    mocks.listPosts.mockResolvedValue({
      docs: [
        {
          accountType: 'credential',
          brandId: 'brand-1',
          id: 'p1',
          logicalPostId: 'internal-id',
          contentType: 'video',
          platform: 'instagram',
          postId: null,
          sourcePostId: 'source-post-1',
          baselineSnapshotId: 'snap-1',
          exclusionReasons: [],
        },
      ],
      total: 1,
    });
    mocks.saveAsPost.mockRejectedValue(
      new Error('The video is still being copied to your Library.'),
    );

    render(
      <AnalyticsProvider>
        <AnalyticsOutliers />
      </AnalyticsProvider>,
    );

    await waitFor(() =>
      expect(screen.getByText('Instagram · Video')).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'repurpose' }));
    const onSubmit = mocks.openPostRepurposeModal.mock.calls[0][1];
    await expect(onSubmit('linkedin', 'deterministic')).rejects.toThrow();

    expect(mocks.notifyError).toHaveBeenCalledWith(
      'The video is still being copied to your Library.',
    );
    expect(mocks.repurpose).not.toHaveBeenCalled();
  });

  it('offers no repurpose for a tracked competitor post', async () => {
    mocks.listPosts.mockResolvedValue({
      docs: [
        {
          accountType: 'social_source',
          brandId: 'brand-1',
          id: 'p1',
          logicalPostId: 'internal-id',
          contentType: 'video',
          platform: 'instagram',
          postId: null,
          sourcePostId: 'source-post-2',
          baselineSnapshotId: 'snap-1',
          exclusionReasons: [],
        },
      ],
      total: 1,
    });

    render(
      <AnalyticsProvider>
        <AnalyticsOutliers />
      </AnalyticsProvider>,
    );

    await waitFor(() =>
      expect(screen.getByText('Instagram · Video')).toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'remix' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'repurpose' }),
    ).not.toBeInTheDocument();
  });

  it('uses the tracked creator baseline and flags unknown promotion', async () => {
    mocks.listPosts.mockResolvedValue({
      docs: [
        {
          accountType: 'social_source',
          contentType: 'reel',
          eligibility: 'unknown',
          isPromotedUnknown: true,
          id: 'p2',
          logicalPostId: 'creator-reel',
          platform: 'instagram',
          views: 90000,
          outlierTier: 'breakout',
          outlierRatio: 3,
          postId: null,
          sourcePostId: 'sp2',
          baselineSnapshotId: 'snap-1',
          exclusionReasons: [],
        },
      ],
      total: 1,
    });
    render(
      <ContextSidebarProvider>
        <AnalyticsProvider>
          <AnalyticsOutliers />
        </AnalyticsProvider>
        <ContextSidebarOutlet testId="rail" />
      </ContextSidebarProvider>,
    );
    fireEvent.click(await screen.findByText('Instagram'));
    expect(await screen.findByText('videoTest')).toBeInTheDocument();
    expect(screen.getByText('uncertain')).toBeInTheDocument();
  });

  it('opens the baseline in the sidebar on row click and links the name to the post', async () => {
    mocks.listPosts.mockResolvedValue({
      docs: [
        {
          id: 'p1',
          logicalPostId: 'internal-id',
          contentType: 'video',
          platform: 'tiktok',
          views: 300000,
          medianViews: 30000,
          sampleSize: 20,
          outlierRatio: 10,
          outlierTier: 'breakout',
          postId: 'post-1',
          sourcePostId: null,
          baselineSnapshotId: 'snap-1',
          exclusionReasons: [],
        },
      ],
      total: 1,
    });

    render(
      <ContextSidebarProvider>
        <AnalyticsProvider>
          <AnalyticsOutliers />
        </AnalyticsProvider>
        <ContextSidebarOutlet testId="rail" />
      </ContextSidebarProvider>,
    );

    const nameLink = await screen.findByRole('link', {
      name: 'TikTok · Video',
    });
    expect(nameLink).toHaveAttribute(
      'href',
      '/org/brand/publishing/posts/post-1',
    );

    fireEvent.click(screen.getByText('TikTok'));

    const panel = await screen.findByTestId('outlier-baseline-panel');
    expect(screen.getByTestId('rail')).toContainElement(panel);
    await waitFor(() =>
      expect(screen.getByText(/Instagram · Reel/)).toBeInTheDocument(),
    );
    expect(mocks.getSnapshot).toHaveBeenCalledWith(
      'snap-1',
      expect.any(AbortSignal),
    );
    expect(screen.getByRole('link', { name: 'openPost' })).toHaveAttribute(
      'href',
      '/org/brand/publishing/posts/post-1',
    );
  });

  it('labels a YouTube multiple as calculated by Genfeed, and no other platform', async () => {
    const doc = {
      baselineSnapshotId: 'snap-1',
      exclusionReasons: [],
      medianViews: 30000,
      outlierRatio: 10,
      outlierTier: 'breakout',
      sampleSize: 20,
      sourcePostId: null,
      views: 300000,
    };
    mocks.listPosts.mockResolvedValue({
      docs: [
        {
          ...doc,
          id: 'p1',
          logicalPostId: 'internal-id',
          contentType: 'video',
          platform: 'youtube',
          postId: 'post-1',
        },
        {
          ...doc,
          id: 'p2',
          logicalPostId: 'tiktok-post',
          platform: 'tiktok',
          postId: 'post-2',
        },
      ],
      total: 2,
    });

    render(
      <ContextSidebarProvider>
        <AnalyticsProvider>
          <AnalyticsOutliers />
        </AnalyticsProvider>
        <ContextSidebarOutlet testId="rail" />
      </ContextSidebarProvider>,
    );

    await screen.findByRole('link', { name: 'YouTube · Video' });
    expect(screen.getAllByText('calculatedByGenfeed')).toHaveLength(1);

    fireEvent.click(screen.getByText('YouTube'));
    expect(await screen.findByText('youtubeMultipleNote')).toBeInTheDocument();
  });

  it('shows insufficient-data empty copy when the ranked list is empty', async () => {
    mocks.listPosts.mockResolvedValue({ docs: [], total: 0 });
    render(
      <AnalyticsProvider>
        <AnalyticsOutliers />
      </AnalyticsProvider>,
    );
    await waitFor(() => expect(screen.getByText('empty')).toBeInTheDocument());
  });

  it('reads the list once per scope instead of refetching on every render', async () => {
    mocks.listPosts.mockResolvedValue({ docs: [], total: 0 });
    // A fresh scope object every render, as the real hook returns.
    const { rerender } = render(
      <AnalyticsProvider>
        <AnalyticsOutliers />
      </AnalyticsProvider>,
    );
    await waitFor(() => expect(screen.getByText('empty')).toBeInTheDocument());
    rerender(
      <AnalyticsProvider>
        <AnalyticsOutliers />
      </AnalyticsProvider>,
    );

    expect(mocks.listPosts).toHaveBeenCalledTimes(1);
  });

  it('sends the platform and tier filters from the subbar', async () => {
    mocks.listPosts.mockResolvedValue({ docs: [], total: 0 });
    render(
      <AnalyticsProvider>
        <AnalyticsOutliers platform="tiktok" tier="breakout" />
      </AnalyticsProvider>,
    );

    await waitFor(() =>
      expect(mocks.listPosts).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId: 'brand-1',
          platform: 'tiktok',
          tier: 'breakout',
        }),
        expect.any(AbortSignal),
      ),
    );
  });

  it('shows an error state instead of an empty list when the read fails', async () => {
    mocks.listPosts.mockRejectedValue(new Error('boom'));
    render(
      <AnalyticsProvider>
        <AnalyticsOutliers />
      </AnalyticsProvider>,
    );

    await waitFor(() =>
      expect(screen.getByText('loadError')).toBeInTheDocument(),
    );
  });

  it('paints the cached list at once when the page is opened again', async () => {
    mocks.listPosts.mockResolvedValue({
      docs: [
        {
          baselineSnapshotId: 'snap-1',
          id: 'p1',
          logicalPostId: 'internal-id',
          contentType: 'video',
          outlierRatio: 4,
          outlierTier: 'breakout',
          platform: 'tiktok',
          postId: 'post-1',
          views: 1000,
        },
      ],
      total: 1,
    });
    const firstVisit = render(
      <AnalyticsProvider>
        <AnalyticsOutliers />
      </AnalyticsProvider>,
    );
    await screen.findByText('TikTok · Video');
    firstVisit.unmount();

    mocks.listPosts.mockReturnValue(new Promise(() => {}));
    render(
      <AnalyticsProvider>
        <AnalyticsOutliers />
      </AnalyticsProvider>,
    );

    expect(screen.getByText('TikTok · Video')).toBeInTheDocument();
  });
});
