import { paginatedResponse } from '@app-tests/paginated-response';
import type { AutoPaginationProps } from '@props/ui/navigation/pagination.props';
import '@testing-library/jest-dom/vitest';
import { ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ContentRunListPage from '@/features/content-runs/list/content-run-list';

const list = vi.fn();
const replace = vi.fn();
const navigation = vi.hoisted(() => ({ searchParams: new URLSearchParams() }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/main/automation/content-runs',
  useRouter: () => ({ push: vi.fn(), replace }),
  useSearchParams: () => navigation.searchParams,
}));

vi.mock('@ui/navigation/pagination/auto-pagination/AutoPagination', () => ({
  default: ({ totalLabel, totals }: AutoPaginationProps) => (
    <nav aria-label="pagination">
      {totals?.totalDocs} {totalLabel} / {totals?.totalPages} pages
    </nav>
  ),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
  }),
  useBrandId: () => 'brand-1',
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ list }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/acme/main${path}`,
  }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('./next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

vi.mock('@services/content/content-runs.service', () => ({
  ContentRunsService: {
    getInstance: vi.fn(),
  },
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    label,
    leading,
  }: {
    children: ReactNode;
    label?: string;
    leading?: ReactNode;
  }) => (
    <section>
      {label ? <h1>{label}</h1> : null}
      {leading}
      {children}
    </section>
  ),
}));

function renderContentRunList() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <ContentRunListPage />
    </QueryClientProvider>,
  );
}

describe('ContentRunListPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    navigation.searchParams = new URLSearchParams();
  });

  it('links every run row to its brand-scoped detail page', async () => {
    list.mockResolvedValue(
      paginatedResponse([
        {
          id: 'run-1',
          brief: { angle: 'AI workflow proof' },
          createdAt: '2026-05-01T09:00:00.000Z',
          skillSlug: 'trend-remix',
          status: 'completed',
          variants: [{ id: 'variant-a' }],
        },
        {
          brief: { hypothesis: 'Turn the trend into a proof thread.' },
          id: 'run-2',
          publish: [{ variantId: 'variant-b' }],
          skillSlug: 'trend-remix',
          status: 'running',
        },
      ]),
    );

    renderContentRunList();

    const firstRun = await screen.findByRole('link', {
      name: /AI workflow proof/,
    });

    expect(firstRun).toHaveAttribute(
      'href',
      '/acme/main/automation/content-runs/run-1',
    );
    expect(
      screen.getByRole('link', {
        name: /Turn the trend into a proof thread\./,
      }),
    ).toHaveAttribute('href', '/acme/main/automation/content-runs/run-2');
    expect(list).toHaveBeenCalledWith(
      'brand-1',
      { limit: ITEMS_PER_PAGE, page: 1, status: undefined },
      expect.any(AbortSignal),
    );
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toBeVisible();
  });

  it('names the skill in words and leaves it out when a run has none', async () => {
    list.mockResolvedValue(
      paginatedResponse([
        {
          brief: { angle: 'Skilled run' },
          id: 'run-1',
          skillSlug: 'trend-remix',
        },
        { brief: { angle: 'Bare run' }, id: 'run-2' },
      ]),
    );

    renderContentRunList();

    expect(
      await screen.findByRole('link', { name: /Skilled run.*Trend Remix/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText('trend-remix')).not.toBeInTheDocument();
    expect(screen.queryByText('content-run')).not.toBeInTheDocument();
  });

  it('requests the server page named in the URL', async () => {
    navigation.searchParams = new URLSearchParams('page=3');
    list.mockResolvedValue(paginatedResponse([]));

    renderContentRunList();

    await waitFor(() =>
      expect(list).toHaveBeenCalledWith(
        'brand-1',
        { limit: ITEMS_PER_PAGE, page: 3, status: undefined },
        expect.any(AbortSignal),
      ),
    );
  });

  it('sends the searched text to the server and explains an empty result', async () => {
    navigation.searchParams = new URLSearchParams('q=launch');
    list.mockResolvedValue(paginatedResponse([]));

    renderContentRunList();

    expect(
      await screen.findByText('No content runs match your search'),
    ).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith(
      'brand-1',
      { limit: ITEMS_PER_PAGE, page: 1, search: 'launch', status: undefined },
      expect.any(AbortSignal),
    );
    expect(
      screen.getByRole('textbox', { name: 'Search content runs' }),
    ).toHaveValue('launch');
    expect(
      screen.queryByRole('link', { name: 'Go to Discovery' }),
    ).not.toBeInTheDocument();
  });

  it('points the empty state back at Discovery, where content runs originate', async () => {
    list.mockResolvedValue(paginatedResponse([]));

    renderContentRunList();

    expect(await screen.findByText('No content runs yet')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Content Runs' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Go to Discovery' }),
    ).toHaveAttribute('href', '/acme/main/discovery');
  });

  it('surfaces a retry affordance when the run list fails to load', async () => {
    list.mockRejectedValue(new Error('boom'));

    renderContentRunList();

    await waitFor(() => {
      expect(
        screen.getByText('Content runs could not be loaded.'),
      ).toBeInTheDocument();
    });
    list.mockResolvedValue(paginatedResponse([]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('No content runs yet')).toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('renders the response total independently of the visible runs', async () => {
    list.mockResolvedValue(
      paginatedResponse(
        [{ id: 'run-1', brief: { angle: 'Paged run' }, status: 'completed' }],
        { totalDocs: 61, totalPages: 5 },
      ),
    );
    renderContentRunList();
    await screen.findByRole('link', { name: /Paged run/ });
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveTextContent('61 runs / 5 pages');
  });

  it('counts a single run in the singular', async () => {
    list.mockResolvedValue(
      paginatedResponse(
        [{ id: 'run-1', brief: { angle: 'Only run' }, status: 'completed' }],
        { totalDocs: 1, totalPages: 1 },
      ),
    );
    renderContentRunList();
    await screen.findByRole('link', { name: /Only run/ });

    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveTextContent('1 run / 1 pages');
  });
});
