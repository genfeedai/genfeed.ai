import { paginatedResponse } from '@app-tests/paginated-response';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import { MemberRole } from '@genfeedai/contracts';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrandsList from './brands-list';
import '@testing-library/jest-dom/vitest';

import { Brand } from '@models/organization/brand.model';

// Built through the real model so the row reads the same `logo` and
// `credentials` relations the list API returns, not hand-set getters.
const mockBrands = [
  new Brand({
    createdAt: '2024-01-01',
    credentials: [
      { id: 'c1', platform: 'instagram' },
      { id: 'c2', platform: 'tiktok' },
      { id: 'c3', platform: 'youtube' },
    ],
    id: '1',
    label: 'Test Brand',
    logo: { cdnUrl: 'https://cdn.example.com/logos/asset-1', id: 'asset-1' },
    slug: 'testbrand',
  } as never),
  new Brand({
    createdAt: '2024-01-02',
    // Shared no Facebook Page, so it only reads ads and is no channel.
    credentials: [
      { externalName: 'Sample Person', id: 'c4', platform: 'facebook' },
    ],
    id: '2',
    label: 'Nologo',
    slug: 'nologo',
  } as never),
];

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: vi.fn(() => ({
    organizationId: 'org-123',
    refreshBrands: vi.fn().mockResolvedValue(undefined),
    settings: { subscriptionTier: 'scale' },
  })),
}));

const viewer = vi.hoisted(() => ({ canReadBrandData: true }));
vi.mock(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand',
  () => ({ useCanReadBrandData: () => viewer.canReadBrandData }),
);

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );
  return {
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: vi.fn(() => vi.fn()),
}));

const accessState = vi.hoisted(() => ({ isSuperAdmin: false }));
const userRole = vi.hoisted(() => ({
  value: 'member' as string | null,
}));

vi.mock(
  '@genfeedai/contexts/providers/access-state/access-state.provider',
  () => ({
    useAccessState: vi.fn(() => accessState),
  }),
);

vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: vi.fn(() => userRole.value),
}));

vi.mock('./brand-move-dialog', () => ({
  default: vi.fn(() => <div data-testid="brand-move-dialog" />),
}));

// What GET /analytics/brands returns: Test Brand has numbers, Nologo has none.
const mockBrandStats = {
  data: [
    {
      avgEngagementRate: 7.6,
      id: '1',
      totalEngagement: 14250,
      totalPosts: 26,
      totalViews: 187500,
    },
  ],
};

const listState = vi.hoisted(() => ({ empty: false, single: false }));

vi.mock('@tanstack/react-query', () => ({
  useQuery: vi.fn((options: { queryKey: string[] }) => {
    if (options.queryKey[0] === 'member-organizations') {
      return {
        data: [
          { id: 'org-123', label: 'Current' },
          { id: 'org-456', label: 'Other' },
        ],
      };
    }
    if (options.queryKey[0] === 'brands-performance') {
      return { data: mockBrandStats, refetch: vi.fn() };
    }
    return {
      data: listState.empty
        ? paginatedResponse([])
        : listState.single
          ? paginatedResponse(mockBrands.slice(0, 1))
          : paginatedResponse(mockBrands, { totalDocs: 61, totalPages: 5 }),
      isLoading: false,
      refetch: vi.fn(),
    };
  }),
  useQueryClient: vi.fn(() => ({
    setQueryData: vi.fn(),
  })),
}));

const brandCreate = vi.hoisted(() => ({ openBrandCreateModal: vi.fn() }));

vi.mock('@app-i18n/AppGlobalModalIntlBoundary', () => ({
  AppAssetCatalogBoundary: ({ children }: { children: ReactNode }) => children,
}));

vi.mock('@/features/brands/sidebar-panel/BrandSidebarPanel', () => ({
  default: ({ brand }: { brand: { label: string } }) => (
    <div data-testid="brand-sidebar-panel">{brand.label}</div>
  ),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useBrandCreateModal: vi.fn(() => brandCreate),
    useConfirmModal: vi.fn(() => ({
      openConfirm: vi.fn(),
    })),
  }),
);

const pushMock = vi.fn();
const replaceMock = vi.fn();
const searchState = vi.hoisted(() => ({ query: '' }));

vi.mock('next/navigation', () => ({
  usePathname: vi.fn(() => '/brands'),
  useRouter: vi.fn(() => ({
    push: pushMock,
    replace: replaceMock,
  })),
  useSearchParams: vi.fn(() => ({
    get: vi.fn((key: string) =>
      new URLSearchParams(searchState.query).get(key),
    ),
    toString: vi.fn(() => searchState.query),
  })),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: vi.fn(() => ({
    orgSlug: 'default',
  })),
}));

vi.mock('@genfeedai/contracts/constants', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@genfeedai/contracts/constants')>();
  return {
    ...actual,
    createBrandAppRoute: vi.fn(
      (orgSlug: string, brandSlug: string, path = '') =>
        `/${orgSlug}/${brandSlug}${path}`,
    ),
  };
});

describe('BrandsList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    accessState.isSuperAdmin = false;
    listState.empty = false;
    listState.single = false;
    searchState.query = '';
    userRole.value = 'member';
  });

  it('should render without crashing', () => {
    const { container } = render(<BrandsList />);
    expect(container.firstChild).toBeInTheDocument();
  });

  it('uses full-pane layout so the list chrome reaches the app borders', () => {
    const { container } = render(<BrandsList />);
    const rootElement = container.firstChild as HTMLElement;

    expect(rootElement).toHaveClass('mx-0');
    expect(rootElement).toHaveClass('max-w-none');
    expect(rootElement).not.toHaveClass('px-5');
    expect(rootElement).not.toHaveClass('max-w-[1280px]');
  });

  it('should display the page title', () => {
    render(<BrandsList />);
    expect(screen.getByText('Brands')).toBeInTheDocument();
  });

  it('should render add brand button', () => {
    render(<BrandsList />);
    expect(screen.getByText('Add Brand')).toBeInTheDocument();
  });

  it('should display brand data in table', () => {
    render(<BrandsList />);
    expect(screen.getByText('Test Brand')).toBeInTheDocument();
    expect(screen.getByText('@testbrand')).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: '3 connected: Instagram, TikTok, YouTube',
      }),
    ).toBeInTheDocument();
  });

  it('shows the brand logo, or the brand initial when none is uploaded', async () => {
    render(<BrandsList />);

    expect(await screen.findByAltText('Test Brand')).toHaveAttribute(
      'src',
      expect.stringContaining('cdn.example.com'),
    );
    expect(screen.getByText('N')).toBeInTheDocument();
  });

  it('counts no platform for a Facebook login that only reads ads', () => {
    render(<BrandsList />);

    expect(screen.getByText('None')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Facebook/ }),
    ).not.toBeInTheDocument();
  });

  it('requests the organization by the query param the API accepts', async () => {
    const { useQuery } = await import('@tanstack/react-query');
    const { useAuthedService } = await import(
      '@hooks/auth/use-authed-service/use-authed-service'
    );
    const findAllPage = vi.fn().mockResolvedValue(paginatedResponse([]));
    vi.mocked(useAuthedService).mockReturnValue((async () => ({
      findAllPage,
    })) as never);
    render(<BrandsList />);

    const [options] = vi.mocked(useQuery).mock.calls[0] as unknown as [
      { queryFn: (context: { signal: AbortSignal }) => Promise<unknown> },
    ];
    await options.queryFn({ signal: new AbortController().signal });

    // `organization` is not a declared query field and is stripped by the API.
    expect(findAllPage).toHaveBeenCalledWith(
      {
        limit: 20,
        organizationId: 'org-123',
        page: 1,
      },
      expect.any(AbortSignal),
    );
  });

  it.each([
    ['label', 'label: 1'],
    ['-label', 'label: -1'],
  ])('sorts the request by ?sort=%s', async (urlSort, apiSort) => {
    const { useQuery } = await import('@tanstack/react-query');
    const { useAuthedService } = await import(
      '@hooks/auth/use-authed-service/use-authed-service'
    );
    const findAllPage = vi.fn().mockResolvedValue(paginatedResponse([]));
    vi.mocked(useAuthedService).mockReturnValue((async () => ({
      findAllPage,
    })) as never);
    searchState.query = `sort=${urlSort}`;
    render(<BrandsList />);

    const [options] = vi.mocked(useQuery).mock.calls[0] as unknown as [
      {
        queryFn: (context: { signal: AbortSignal }) => Promise<unknown>;
        queryKey: unknown[];
      },
    ];
    await options.queryFn({ signal: new AbortController().signal });

    expect(options.queryKey).toEqual(['brands', 'org-123', 1, apiSort, '']);
    expect(findAllPage).toHaveBeenCalledWith(
      {
        limit: 20,
        organizationId: 'org-123',
        page: 1,
        sort: apiSort,
      },
      expect.any(AbortSignal),
    );
  });

  it('sends the ?q= search to the API and keys the query by it', async () => {
    const { useQuery } = await import('@tanstack/react-query');
    const { useAuthedService } = await import(
      '@hooks/auth/use-authed-service/use-authed-service'
    );
    const findAllPage = vi.fn().mockResolvedValue(paginatedResponse([]));
    vi.mocked(useAuthedService).mockReturnValue((async () => ({
      findAllPage,
    })) as never);
    searchState.query = 'q=acme';
    render(<BrandsList />);

    const [options] = vi.mocked(useQuery).mock.calls[0] as unknown as [
      {
        queryFn: (context: { signal: AbortSignal }) => Promise<unknown>;
        queryKey: unknown[];
      },
    ];
    await options.queryFn({ signal: new AbortController().signal });

    expect(options.queryKey).toEqual([
      'brands',
      'org-123',
      1,
      undefined,
      'acme',
    ]);
    expect(findAllPage).toHaveBeenCalledWith(
      {
        limit: 20,
        organizationId: 'org-123',
        page: 1,
        search: 'acme',
      },
      expect.any(AbortSignal),
    );
    expect(screen.getByRole('textbox', { name: 'Search brands' })).toHaveValue(
      'acme',
    );
  });

  it('writes the search to ?q= from the search field', async () => {
    render(<BrandsList />);

    fireEvent.change(screen.getByRole('textbox', { name: 'Search brands' }), {
      target: { value: 'acme' },
    });

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/brands?q=acme', {
        scroll: false,
      });
    });
  });

  it('shows the no-match state instead of the add call to action when a search finds nothing', async () => {
    listState.empty = true;
    searchState.query = 'q=nothing-here';
    render(<BrandsList />);

    expect(
      (await screen.findAllByText('No brands match your search.')).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText('No brands yet')).toBeNull();
  });

  it('shows the slug under the brand name and no Slug or Created column', () => {
    render(<BrandsList />);

    const slug = screen.getByText('@testbrand');
    const name = screen.getByText('Test Brand');
    expect(slug.parentElement).toBe(name.parentElement);
    expect(
      screen.queryByRole('columnheader', { name: /^slug/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('columnheader', { name: /^created/i }),
    ).not.toBeInTheDocument();
  });

  it("shows each brand's views, posts and engagement for the last 30 days", () => {
    render(<BrandsList />);

    for (const header of [
      'Posts (30d)',
      'Views (30d)',
      'Engagement (30d)',
      'Eng. rate (30d)',
    ]) {
      expect(
        screen.getByRole('columnheader', { name: header }),
      ).toBeInTheDocument();
    }
    const row = screen.getByText('Test Brand').closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('26');
    expect(row).toHaveTextContent('188K');
    expect(row).toHaveTextContent('14K');
    expect(row).toHaveTextContent('7.60%');
  });

  it('shows a dash for a brand the analytics read did not return', () => {
    render(<BrandsList />);

    const row = screen.getByText('Nologo').closest('tr') as HTMLElement;
    expect(within(row).getAllByText('-')).toHaveLength(4);
  });

  it.each([true, false])(
    'asks for brand analytics only if the viewer may read them: %s',
    async (canReadBrandData) => {
      const { useQuery } = await import('@tanstack/react-query');
      vi.mocked(useQuery).mockClear();
      viewer.canReadBrandData = canReadBrandData;
      render(<BrandsList />);
      viewer.canReadBrandData = true;

      const analytics = vi
        .mocked(useQuery)
        .mock.calls.map(
          ([call]) =>
            call as unknown as { enabled: boolean; queryKey: string[] },
        )
        .find((call) => call.queryKey[0] === 'brands-performance');
      expect(analytics?.enabled).toBe(canReadBrandData);
    },
  );

  it("reads the organization's brand analytics for the last 30 UTC days", async () => {
    const { useQuery } = await import('@tanstack/react-query');
    const { useAuthedService } = await import(
      '@hooks/auth/use-authed-service/use-authed-service'
    );
    const getBrandsWithStats = vi.fn().mockResolvedValue(mockBrandStats);
    vi.mocked(useAuthedService).mockReturnValue((async () => ({
      getBrandsWithStats,
    })) as never);
    render(<BrandsList />);

    const [options] = vi
      .mocked(useQuery)
      .mock.calls.map(
        ([call]) =>
          call as unknown as {
            queryFn: (context: { signal: AbortSignal }) => Promise<unknown>;
            queryKey: string[];
          },
      )
      .filter((call) => call.queryKey[0] === 'brands-performance');
    await options.queryFn({ signal: new AbortController().signal });

    const [params] = getBrandsWithStats.mock.calls[0] as [
      {
        endDate: string;
        limit: number;
        organizationId: string;
        startDate: string;
      },
    ];
    expect(params.organizationId).toBe('org-123');
    expect(params.limit).toBe(100);
    const days =
      (Date.parse(params.endDate) - Date.parse(params.startDate)) / 86_400_000;
    expect(days).toBe(29);
  });

  it('links the brand name to its profile page', () => {
    render(<BrandsList />);

    // A real anchor on the name: cmd-click opens it in a new tab.
    const link = screen.getByRole('link', { name: 'Open Test Brand settings' });
    expect(link).toHaveAttribute(
      'href',
      '/default/testbrand/agent?settings=brand%2Fprofile',
    );
    expect(link).toHaveTextContent('Test Brand');
  });

  it('opens the add brand dialog from the header button', () => {
    brandCreate.openBrandCreateModal.mockClear();
    render(<BrandsList />);

    fireEvent.click(screen.getByText('Add Brand'));

    expect(brandCreate.openBrandCreateModal).toHaveBeenCalledWith(
      expect.any(Function),
    );
  });

  it('opens the brand overview in the context sidebar when the rest of the row is clicked', () => {
    render(
      <ContextSidebarProvider>
        <ContextSidebarOutlet />
        <BrandsList />
      </ContextSidebarProvider>,
    );

    const row = screen
      .getByRole('link', { name: 'Open Test Brand settings' })
      .closest('tr');
    expect(row).not.toBeNull();
    fireEvent.click(row as HTMLTableRowElement);

    expect(screen.getByTestId('brand-sidebar-panel')).toHaveTextContent(
      'Test Brand',
    );
  });

  it('offers no selection or move action to members who cannot move brands', async () => {
    render(<BrandsList />);

    // Let the lazily loaded checkbox appear if it was going to.
    await screen.findAllByRole('button', { name: 'Open settings' });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Move Brand' }),
    ).not.toBeInTheDocument();
  });

  // The table loads its checkbox lazily, so wait for it.
  it('lets an owner with another organization select brands to move', async () => {
    userRole.value = MemberRole.OWNER;
    render(<BrandsList />);

    expect((await screen.findAllByRole('checkbox')).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Move Brand' })).toHaveLength(
      mockBrands.length,
    );
  });

  it('lets a superadmin move brands without an elevated role', async () => {
    accessState.isSuperAdmin = true;
    render(<BrandsList />);

    expect((await screen.findAllByRole('checkbox')).length).toBeGreaterThan(0);
  });
  it('renders server totals instead of the number of visible rows', () => {
    render(<BrandsList />);
    expect(screen.getByText('61 brands')).toBeVisible();
  });

  it('counts a single brand in the singular', () => {
    listState.single = true;
    render(<BrandsList />);
    expect(screen.getByText('1 brand')).toBeVisible();
  });
});
