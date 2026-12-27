import {
  fireEvent,
  render as renderBare,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import UsagePages from '@/features/settings/cost-usage/UsagePages';
import { UsageFiltersProvider } from '@/features/settings/cost-usage/usage-filters.context';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

// Covered by the Credits page test; it reads the wallet, not the report.
vi.mock('@/features/settings/account-usage/AccountUsageCard', () => ({
  default: () => <div data-testid="account-usage" />,
}));

const entries = vi.hoisted(() => ({ total: 53 }));

const { mockExportUsageCsv, mockGetEntriesPage, mockUseQuery } = vi.hoisted(
  () => ({
    mockExportUsageCsv: vi.fn(),
    mockGetEntriesPage: vi.fn(),
    mockUseQuery: vi.fn(),
  }),
);

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-1',
    brands: [{ id: 'brand-1', label: 'Demo', slug: 'demo' }],
    isReady: true,
    organizationId: 'organization-1',
    selectedBrand: { id: 'brand-1', label: 'Demo', slug: 'demo' },
  }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    exportUsageCsv: mockExportUsageCsv,
    getEntriesPage: mockGetEntriesPage,
  }),
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: { queryKey: unknown[] }) => mockUseQuery(options),
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: vi.fn(), success: vi.fn() }),
  },
}));

const render = (ui: ReactElement) =>
  renderBare(ui, { wrapper: UsageFiltersProvider });

describe('UsagePages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    entries.total = 53;
    mockExportUsageCsv.mockResolvedValue(new ArrayBuffer(4));
    mockUseQuery.mockImplementation((options: { queryKey: unknown[] }) => {
      if (String(options.queryKey[0]).includes('summary')) {
        return {
          data: {
            byBrand: [
              {
                brandId: 'brand-1',
                brandLabel: 'Demo',
                byokCount: 1,
                creditsUsed: 18.5,
                generationCount: 3,
                llmCount: 2,
                mediaCount: 1,
                providerCostMicros: 2_750_000,
                providerCostUsd: 2.75,
              },
            ],
            daily: [],
            from: '2026-08-01T00:00:00.000Z',
            to: '2026-08-26T23:59:59.999Z',
            total: {
              byokCount: 1,
              creditsUsed: 18.5,
              generationCount: 3,
              llmCount: 2,
              mediaCount: 1,
              providerCostMicros: 2_750_000,
              providerCostUsd: 2.75,
            },
          },
          error: null,
          isFetching: false,
          isLoading: false,
          refetch: vi.fn(),
        };
      }

      return {
        data:
          options.queryKey[0] === 'settings-workflow-runs'
            ? { docs: [], limit: 25, skip: 0, total: 0 }
            : {
                total: entries.total,
                limit: 25,
                skip: 0,
                docs: [
                  {
                    brandId: 'brand-1',
                    brandLabel: 'Demo',
                    category: 'image',
                    createdAt: '2026-08-20T10:00:00.000Z',
                    creditsUsed: 0,
                    entryType: 'media',
                    id: 'media-1',
                    isByok: false,
                    model: 'black-forest-labs/flux-schnell',
                    provider: 'replicate',
                    providerCostMicros: 125_000,
                    providerCostUsd: 0.125,
                    referenceId: 'ingredient-1',
                  },
                ],
              },
        error: null,
        isFetching: false,
        isLoading: false,
        refetch: vi.fn(),
      };
    });
  });

  it('shows usage shares and charts without credit totals or vendor accounting', async () => {
    const user = userEvent.setup();
    render(<UsagePages />);
    expect(
      screen.getByRole('heading', { name: 'Overview' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('account-usage')).toBeInTheDocument();
    expect(screen.getByText('100%')).toBeInTheDocument();
    expect(screen.queryByText(/18\.5|GEN\b/)).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Daily usage (% of this period)' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Daily generations' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/provider|\$2.75|BYOK/i)).not.toBeInTheDocument();
    expect(screen.queryByText('flux-schnell')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Filters/ }));
    expect(
      await screen.findByRole('menuitem', { name: /^Date range/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('menuitem', { name: /^Brand/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  describe('zero usage', () => {
    const totals = (creditsUsed: number, generationCount: number) => ({
      byokCount: 0,
      creditsUsed,
      generationCount,
      llmCount: generationCount,
      mediaCount: 0,
      providerCostMicros: 0,
      providerCostUsd: 0,
    });
    const mockSummary = (creditsUsed: number, generationCount: number) => {
      mockUseQuery.mockImplementation((options: { queryKey: unknown[] }) => ({
        data: String(options.queryKey[0]).includes('summary')
          ? {
              byBrand: [
                {
                  brandId: 'brand-1',
                  brandLabel: 'Demo',
                  ...totals(creditsUsed, generationCount),
                },
              ],
              daily: [],
              from: '2026-08-01T00:00:00.000Z',
              to: '2026-08-26T23:59:59.999Z',
              total: totals(creditsUsed, generationCount),
            }
          : [],
        error: null,
        isFetching: false,
        isLoading: false,
        refetch: vi.fn(),
      }));
    };

    it('never renders zero credits as "Free" when generations ran without recorded credits', () => {
      mockSummary(0, 4);
      render(<UsagePages />);

      expect(screen.queryByText('Free')).not.toBeInTheDocument();
      expect(screen.queryByText('0%')).not.toBeInTheDocument();
      expect(screen.getByText('Not recorded')).toBeInTheDocument();
    });

    it('shows "0%" for a period with no generations and no credits', () => {
      mockSummary(0, 0);
      render(<UsagePages />);

      expect(screen.queryByText('Free')).not.toBeInTheDocument();
      expect(screen.queryByText('Not recorded')).not.toBeInTheDocument();
      expect(screen.getByText('0%')).toBeInTheDocument();
    });
  });

  it('has no tabs: each page is an entry of the settings menu', () => {
    for (const subpage of [undefined, 'generations', 'workflow-runs']) {
      const { unmount } = render(<UsagePages subpage={subpage} />);
      expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
      expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('keeps the picked period when moving to another usage page', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<UsagePages />);
    await user.click(screen.getByRole('button', { name: /^Filters/ }));
    screen.getByRole('menuitem', { name: /^Date range/ }).focus();
    await user.keyboard('{ArrowRight}');
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'Last 7 days' }),
    );

    mockUseQuery.mockClear();
    rerender(<UsagePages subpage="workflow-runs" />);

    const query = mockUseQuery.mock.calls.findLast(
      ([options]) => options.queryKey[0] === 'settings-workflow-runs',
    )?.[0].queryKey[2];
    expect(Date.parse(query.to) - Date.parse(query.from)).toBe(7 * 86_400_000);
  });

  it('says a list could not load instead of calling it empty', () => {
    mockUseQuery.mockReturnValue({
      data: undefined,
      error: new Error('down'),
      isFetching: false,
      isLoading: false,
      refetch: vi.fn(),
    });
    render(<UsagePages subpage="workflow-runs" />);
    expect(
      screen.getByText('Could not load usage. Try refreshing.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('No workflow runs in this period'),
    ).not.toBeInTheDocument();
  });

  it('counts one ledger entry in the singular', () => {
    entries.total = 1;
    render(<UsagePages subpage="generations" lockedBrandId="brand-1" />);

    expect(screen.getByText('1 entry')).toBeInTheDocument();
  });

  it('paginates the ledger and resets the page when the brand changes', async () => {
    const { rerender } = render(
      <UsagePages subpage="generations" lockedBrandId="brand-1" />,
    );
    expect(screen.getByText('flux-schnell')).toBeInTheDocument();
    expect(screen.getByText('Not recorded')).toBeInTheDocument();
    expect(
      screen.queryByText(/replicate|black-forest-labs|\$0.125/i),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: /next page/i }));
    expect(mockUseQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: [
          'settings-cost-entries',
          'organization-1',
          expect.any(Object),
          2,
        ],
      }),
    );
    const pageQuery = mockUseQuery.mock.calls.findLast(
      ([options]) => options.queryKey[0] === 'settings-cost-entries',
    )?.[0];
    await pageQuery.queryFn();
    expect(mockGetEntriesPage).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-1', limit: 25, skip: 25 }),
    );
    mockUseQuery.mockClear();
    rerender(<UsagePages subpage="generations" lockedBrandId="brand-2" />);
    await waitFor(() =>
      expect(mockUseQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          queryKey: [
            'settings-cost-entries',
            'organization-1',
            expect.objectContaining({ brandId: 'brand-2' }),
            1,
          ],
        }),
      ),
    );
  });

  it('locks brand settings to the route brand and downloads the scoped CSV', async () => {
    const createObjectUrl = vi.fn(() => 'blob:cost-export');
    const revokeObjectUrl = vi.fn();
    Object.defineProperty(window.URL, 'createObjectURL', {
      configurable: true,
      value: createObjectUrl,
    });
    Object.defineProperty(window.URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectUrl,
    });

    render(<UsagePages subpage="generations" lockedBrandId="brand-1" />);

    await userEvent.click(screen.getByRole('button', { name: /^Filters/ }));
    expect(
      await screen.findByRole('menuitem', { name: /^Date range/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('menuitem', { name: /^Brand/ }),
    ).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByText('Provider cost')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Export' }));

    await waitFor(() => {
      expect(mockExportUsageCsv).toHaveBeenCalledWith(
        expect.objectContaining({ brandId: 'brand-1' }),
      );
    });
    expect(createObjectUrl).toHaveBeenCalled();
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:cost-export');
  });

  it("leaves the account's plan off a brand's overview", () => {
    render(<UsagePages lockedBrandId="brand-1" />);
    expect(screen.getByRole('heading', { name: 'Overview' })).toBeVisible();
    expect(screen.queryByTestId('account-usage')).not.toBeInTheDocument();
  });
});
