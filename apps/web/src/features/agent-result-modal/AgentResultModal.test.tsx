// @vitest-environment jsdom
import { restoreAnalyticsSurfaceState } from '@app/(protected)/[orgSlug]/[brandSlug]/analytics/_surface/analytics-work-surface-state';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findByIds: vi.fn(),
  getTrendsDiscovery: vi.fn(),
  history: [] as string[],
}));

function currentUrl(): URL {
  return new URL(mocks.history.at(-1) ?? '/', 'https://app.test');
}

vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'moonrise', orgSlug: 'acme' }),
  usePathname: () => currentUrl().pathname,
  useRouter: () => ({
    push: (target: string) => {
      mocks.history.push(target);
    },
    replace: (target: string) => {
      mocks.history[mocks.history.length - 1] = target;
    },
  }),
  useSearchParams: () => currentUrl().searchParams,
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@app-i18n/AppGlobalModalIntlBoundary', () => ({
  AppAnalyticsCatalogBoundary: ({ children }: { children: ReactNode }) =>
    children,
  AppAssetCatalogBoundary: ({ children }: { children: ReactNode }) => children,
  AppDiscoveryCatalogBoundary: ({ children }: { children: ReactNode }) =>
    children,
  AppPublishingCatalogBoundary: ({ children }: { children: ReactNode }) =>
    children,
}));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
  }),
}));
vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/acme/moonrise${path}`,
    orgHref: (path: string) => `/acme/~${path}`,
  }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    findByIds: mocks.findByIds,
    getCorpusFreshnessHealth: async () => null,
    getPreferences: async () => null,
    getTrendingHashtags: async () => [],
    getTrendingSounds: async () => [],
    getTrendsDiscovery: mocks.getTrendsDiscovery,
    getViralVideos: async () => [],
  }),
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('@/components/ingredients/inspector/IngredientInspectorRail', () => ({
  default: ({
    ingredient,
    onDeleted,
  }: {
    ingredient: { id: string };
    onDeleted: () => void;
  }) => (
    <>
      <p>Inspector of {ingredient.id}</p>
      <input aria-label="Label" />
      <button onClick={onDeleted} type="button">
        Delete
      </button>
    </>
  ),
}));

vi.mock('@/features/posts/detail/PostDetailPanel', async () => {
  const { ContextSidebarPanel } = await import(
    '@contexts/ui/context-sidebar-context'
  );
  return {
    default: ({ onClose, postId }: { onClose: () => void; postId: string }) => (
      <ContextSidebarPanel
        onClose={onClose}
        selection={{
          id: postId,
          kind: 'post',
          origin: 'user',
          title: 'Launch post',
        }}
      >
        <p>Details of {postId}</p>
        <button onClick={onClose} type="button">
          Delete
        </button>
      </ContextSidebarPanel>
    ),
  };
});
vi.mock('@/components/guards/feature/FeatureGate', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock(
  '@/features/analytics/organization-overview/analytics-organization-overview',
  async () => {
    const { useAnalyticsContext } = await import(
      '@contexts/analytics/analytics-context'
    );
    const { formatApiDate } = await import('@helpers/utils/date-range.util');
    return {
      default: function OverviewStub({
        basePath,
        hasBrandSidebar,
      }: {
        basePath: string;
        hasBrandSidebar: boolean;
      }) {
        const { dateRange } = useAnalyticsContext();
        return (
          <p>
            {[
              basePath,
              formatApiDate(dateRange.startDate ?? new Date(0)),
              formatApiDate(dateRange.endDate ?? new Date(0)),
              hasBrandSidebar ? 'sidebar' : 'page rows',
            ].join(' ')}
          </p>
        );
      },
    };
  },
);

import AgentResultModal from './AgentResultModal';

const PAGE = '/acme/moonrise/agent/t1';
const asset = {
  brandId: 'brand-1',
  category: 'image',
  id: 'asset-1',
  isDeleted: false,
  metadataLabel: 'Sunrise',
  organizationId: 'org-1',
};
const trend = {
  createdAt: '2026-12-18T10:00:00.000Z',
  expiresAt: '2026-12-25T10:00:00.000Z',
  growthRate: 12,
  id: 'trend-1',
  isCurrent: true,
  mentions: 5400,
  metadata: {},
  platform: 'tiktok',
  requiresAuth: false,
  topic: 'Cozy gaming',
  viralityScore: 72,
};

function renderModal() {
  const ui = <AgentResultModal />;
  return render(ui, { wrapper: queryClientWrapper(createTestQueryClient()) });
}

describe('AgentResultModal', () => {
  beforeEach(() => {
    mocks.history = [`${PAGE}?keep=1&result=media%3Aasset-1`];
    mocks.findByIds.mockReset().mockResolvedValue([asset]);
  });

  it.each([
    PAGE,
    `${PAGE}?result=other%3Aasset-1`,
    `${PAGE}?result=analytics%3A5d`,
  ])('renders nothing at %s', (url) => {
    mocks.history = [url];
    renderModal();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.findByIds).not.toHaveBeenCalled();
  });

  it('shows the asset with a link to its place in the Library', async () => {
    renderModal();

    expect(await screen.findByText('Inspector of asset-1')).toBeVisible();
    expect(screen.getByRole('dialog', { name: 'Sunrise' })).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Open in Library' }),
    ).toHaveAttribute(
      'href',
      '/acme/moonrise/library/assets?type=image&asset=asset-1',
    );
  });

  it("links another brand's asset to the organization Library", async () => {
    mocks.findByIds.mockResolvedValue([{ ...asset, brandId: 'brand-2' }]);
    renderModal();

    expect(
      await screen.findByRole('link', { name: 'Open in Library' }),
    ).toHaveAttribute(
      'href',
      '/acme/~/library/assets?type=image&asset=asset-1',
    );
  });

  it.each([
    ['of another organization', [{ ...asset, organizationId: 'org-2' }]],
    ['that was deleted', [{ ...asset, isDeleted: true }]],
    ['that does not exist', []],
  ])('never shows an asset %s', async (_label, records) => {
    mocks.findByIds.mockResolvedValue(records);
    renderModal();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This asset is unavailable',
    );
    expect(screen.queryByText('Inspector of asset-1')).toBeNull();
    expect(screen.queryByText('Sunrise')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it.each(['Done', 'Close', 'Delete'])(
    'returns to the conversation with %s',
    async (name) => {
      renderModal();
      await screen.findByText('Inspector of asset-1');

      fireEvent.click(screen.getByRole('button', { name }));

      expect(mocks.history).toEqual([`${PAGE}?keep=1`]);
    },
  );

  it('returns to the conversation with Escape', async () => {
    renderModal();
    await screen.findByText('Inspector of asset-1');

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });

    expect(mocks.history).toEqual([`${PAGE}?keep=1`]);
  });

  it('stays open when Escape leaves a field in the details', async () => {
    renderModal();

    fireEvent.keyDown(await screen.findByRole('textbox', { name: 'Label' }), {
      key: 'Escape',
    });

    expect(mocks.history).toEqual([`${PAGE}?keep=1&result=media%3Aasset-1`]);
  });

  describe('with a post', () => {
    beforeEach(() => {
      mocks.history = [`${PAGE}?keep=1&result=post%3Apost-1`];
    });

    it('shows the post with a link to its page', async () => {
      renderModal();

      expect(await screen.findByText('Details of post-1')).toBeVisible();
      expect(screen.getByRole('dialog', { name: 'Launch post' })).toBeVisible();
      expect(screen.getByRole('link', { name: 'Open post' })).toHaveAttribute(
        'href',
        '/acme/moonrise/publishing/posts/post-1',
      );
      expect(mocks.findByIds).not.toHaveBeenCalled();
    });

    it.each(['Done', 'Close', 'Delete'])(
      'returns to the conversation with %s',
      async (name) => {
        renderModal();
        await screen.findByText('Details of post-1');

        fireEvent.click(screen.getByRole('button', { name }));

        expect(mocks.history).toEqual([`${PAGE}?keep=1`]);
      },
    );
  });

  describe('with analytics', () => {
    beforeEach(() => {
      vi.useFakeTimers({
        now: new Date('2026-12-19T12:00:00.000Z'),
        toFake: ['Date'],
      });
      mocks.history = [`${PAGE}?keep=1&result=analytics%3A7d`];
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('shows the days the agent reported on, and links to the same days', () => {
      renderModal();

      expect(
        screen.getByRole('dialog', { name: 'Analytics, last 7 days' }),
      ).toBeVisible();
      expect(
        screen.getByText('/acme/~/analytics 2026-12-12 2026-12-18 page rows'),
      ).toBeVisible();
      expect(
        screen.getByRole('link', { name: 'Open analytics' }),
      ).toHaveAttribute(
        'href',
        '/acme/~/analytics/overview?startDate=2026-12-12&endDate=2026-12-18',
      );
    });

    it.each([7, 30, 90])(
      'links to days the analytics page accepts, for %i days',
      (days) => {
        mocks.history = [`${PAGE}?result=analytics%3A${days}d`];
        renderModal();

        const href = screen
          .getByRole('link', { name: 'Open analytics' })
          .getAttribute('href');
        const { pathname, searchParams } = new URL(href ?? '', 'http://app');
        const restored = restoreAnalyticsSurfaceState({
          pathname,
          searchParams,
        });

        expect(restored.dateRangeKeys).toEqual({
          endDate: searchParams.get('endDate'),
          startDate: searchParams.get('startDate'),
        });
      },
    );

    it('returns to the conversation with Done', () => {
      renderModal();

      fireEvent.click(screen.getByRole('button', { name: 'Done' }));

      expect(mocks.history).toEqual([`${PAGE}?keep=1`]);
    });
  });

  describe('with trends', () => {
    beforeEach(() => {
      mocks.getTrendsDiscovery
        .mockReset()
        .mockResolvedValue({ trends: [trend] });
      mocks.history = [`${PAGE}?keep=1&result=trends%3Atiktok`];
    });

    it("lists the platform's trends, each linked to its page", async () => {
      renderModal();

      expect(
        await screen.findByRole('link', { name: 'Open Cozy gaming' }),
      ).toHaveAttribute('href', '/acme/moonrise/discovery/trends/trend-1');
      expect(screen.getByRole('dialog', { name: 'Trends' })).toBeVisible();
      expect(screen.getByRole('link', { name: 'Open trends' })).toHaveAttribute(
        'href',
        '/acme/moonrise/discovery/trends?source=trends',
      );
      expect(mocks.getTrendsDiscovery.mock.lastCall?.[0]).toMatchObject({
        brandId: 'brand-1',
        platform: 'tiktok',
        relevance: 'brand',
      });
    });

    it('shows every platform for a card about all of them', async () => {
      mocks.history = [`${PAGE}?result=trends%3Aall`];
      renderModal();

      await screen.findByRole('link', { name: 'Open Cozy gaming' });
      expect(
        mocks.getTrendsDiscovery.mock.lastCall?.[0].platform,
      ).toBeUndefined();
    });

    it('says so when the trends shown are not matched to the brand', async () => {
      mocks.getTrendsDiscovery.mockImplementation(
        async ({ relevance }: { relevance: string }) => ({
          trends: relevance === 'market' ? [trend] : [],
        }),
      );
      renderModal();

      await screen.findByRole('link', { name: 'Open Cozy gaming' });
      expect(screen.getByText('Showing shared market trends')).toBeVisible();
    });

    it('reports a failed load instead of an empty list', async () => {
      mocks.getTrendsDiscovery.mockRejectedValue(new Error('offline'));
      renderModal();

      expect(await screen.findByRole('alert')).toBeVisible();
      expect(screen.queryByRole('table')).toBeNull();
      expect(screen.queryByText(/No trends match/)).toBeNull();
    });

    it('returns to the conversation with Done', async () => {
      renderModal();
      await screen.findByRole('link', { name: 'Open Cozy gaming' });

      fireEvent.click(screen.getByRole('button', { name: 'Done' }));

      expect(mocks.history).toEqual([`${PAGE}?keep=1`]);
    });
  });
});
