import '@testing-library/jest-dom/vitest';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import type { Post } from '@models/content/post.model';
import {
  fireEvent,
  render as renderView,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AnalyticsPlatformDetail from '@/features/analytics/platform-detail/analytics-platform-detail';

const pushMock = vi.fn();

const platformPost = {
  id: 'post-1',
  ingredients: [{ metadataLabel: 'Platform detail post' }],
  platform: 'twitter',
  publishedAt: '2026-03-10T10:00:00.000Z',
  totalComments: 12,
  totalLikes: 42,
  totalShares: 3,
  totalViews: 900,
} as Post;

const brandsServiceMock = {
  findBrandPosts: vi.fn(async () => [platformPost]),
  findOne: vi.fn(async () => ({ label: 'Acme' })),
};

vi.mock('next/image', () => ({
  default: (props: React.ImgHTMLAttributes<HTMLImageElement>) => (
    <img {...props} alt={props.alt || ''} />
  ),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({
    push: pushMock,
  }),
}));

vi.mock('@contexts/analytics/analytics-context', () => ({
  useAnalyticsContext: () => ({
    refreshTrigger: 0,
  }),
}));

// `useAuthedService` returns a `useCallback`-stable resolver; a fresh async
// function per render re-fires consumer effects on every commit.
const resolveBrandsService = async () => brandsServiceMock;

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => resolveBrandsService,
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/acme/moonrise${path}`,
  }),
}));

vi.mock('@/features/posts/detail/PostDetailPanel', () => ({
  __esModule: true,
  default: ({ postId }: { postId: string | null }) => (
    <div data-testid="post-detail-overlay">{postId ?? 'closed'}</div>
  ),
}));

vi.mock('@ui/display/table/Table', () => ({
  __esModule: true,
  default: ({
    columns,
    items,
    onRowClick,
  }: {
    columns: Array<{ render?: (post: Post) => React.ReactNode }>;
    items: Post[];
    onRowClick?: (post: Post) => void;
  }) =>
    // Render the row only once posts have actually loaded, so `waitFor` in the
    // suite blocks on the fetch instead of on a button that exists from the
    // first paint with an empty `items`.
    items.length > 0 ? (
      <div>
        <button type="button" onClick={() => onRowClick?.(items[0])}>
          Open analytics platform row
        </button>
        {columns[0]?.render?.(items[0])}
      </div>
    ) : null,
}));

/** Every render in a test shares one cache, as the app's provider does. */
const queryClient = createTestQueryClient();

function render(ui: ReactNode) {
  return renderView(ui, { wrapper: queryClientWrapper(queryClient) });
}

describe('AnalyticsPlatformDetail', () => {
  beforeEach(() => {
    queryClient.clear();
    pushMock.mockReset();
    brandsServiceMock.findBrandPosts.mockClear();
    brandsServiceMock.findOne.mockClear();
  });

  it('opens the shared post detail overlay from the analytics table row', async () => {
    render(<AnalyticsPlatformDetail brandId="brand-1" platform="twitter" />);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /open analytics platform row/i }),
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', { name: /open analytics platform row/i }),
    );

    expect(screen.getByTestId('post-detail-overlay')).toHaveTextContent(
      'post-1',
    );
  });

  it('paints the loaded posts straight away when you come back', async () => {
    const first = render(
      <AnalyticsPlatformDetail brandId="brand-1" platform="twitter" />,
    );
    await screen.findByRole('link', { name: 'Platform detail post' });
    first.unmount();

    render(<AnalyticsPlatformDetail brandId="brand-1" platform="twitter" />);

    expect(
      screen.getByRole('link', { name: 'Platform detail post' }),
    ).toBeInTheDocument();
  });

  it('writes the platform name the way the platform does', () => {
    render(<AnalyticsPlatformDetail brandId="brand-1" platform="tiktok" />);

    expect(screen.getByText('TikTok Metrics')).toBeInTheDocument();
  });

  it('links the post caption to the post page', async () => {
    render(<AnalyticsPlatformDetail brandId="brand-1" platform="twitter" />);

    expect(
      await screen.findByRole('link', { name: 'Platform detail post' }),
    ).toHaveAttribute('href', '/acme/moonrise/publishing/posts/post-1');
  });
});

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
