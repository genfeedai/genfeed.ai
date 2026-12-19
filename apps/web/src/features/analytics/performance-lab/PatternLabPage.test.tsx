import { EMPTY_PAGE_TOTALS } from '@genfeedai/contracts/constants';
import type { AutoPaginationProps } from '@props/ui/navigation/pagination.props';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PatternLabPage from '@/features/analytics/performance-lab/PatternLabPage';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

const usePatternContextMock = vi.fn();
const useAnalyticsToolbarMock = vi.fn();
const replaceMock = vi.fn();
let searchParamsValue = '';

vi.mock('next/navigation', () => ({
  usePathname: () => '/org/brand/analytics/performance-lab',
  useRouter: () => ({ replace: replaceMock }),
  useSearchParams: () => new URLSearchParams(searchParamsValue),
}));

vi.mock('@genfeedai/contexts/analytics/analytics-context', () => ({
  useAnalyticsToolbar: (...args: unknown[]) => useAnalyticsToolbarMock(...args),
  useOptionalAnalyticsContext: () => null,
}));

vi.mock(
  '@/hooks/data/analytics/use-pattern-context/use-pattern-context',
  () => ({
    usePatternContext: (...args: unknown[]) => usePatternContextMock(...args),
  }),
);

vi.mock('@/features/analytics/performance-lab/PatternCard', () => ({
  default: ({ pattern }: { pattern: { label: string } }) => (
    <div data-testid="pattern-card">{pattern.label}</div>
  ),
}));

vi.mock('@ui/navigation/pagination/auto-pagination/AutoPagination', () => ({
  default: ({ totalLabel, totals }: AutoPaginationProps) => (
    <div data-testid="auto-pagination">
      {totalLabel}: {totals?.totalDocs} rows / {totals?.totalPages} pages
    </div>
  ),
}));

const patterns = [
  { id: 'pattern-1', label: 'Curiosity hook', patternType: 'hook_formula' },
  { id: 'pattern-2', label: 'Direct CTA', patternType: 'cta_formula' },
];

describe('PatternLabPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchParamsValue = '';
    usePatternContextMock.mockReturnValue({
      error: null,
      isLoading: false,
      patterns,
      pageTotals: { totalDocs: patterns.length, totalPages: 1 },
    });
  });

  it('loads page 1 by default and renders the pagination controls', () => {
    render(<PatternLabPage />);

    expect(usePatternContextMock).toHaveBeenCalledWith(expect.anything(), 1);
    expect(screen.getAllByTestId('pattern-card')).toHaveLength(2);
    expect(screen.getByTestId('auto-pagination')).toHaveTextContent('patterns');
  });

  it('publishes the filters to the subbar instead of rendering them in the content', () => {
    render(<PatternLabPage />);

    expect(useAnalyticsToolbarMock).toHaveBeenCalledWith(expect.anything());
    expect(screen.queryByText('Platform')).toBeNull();
    expect(screen.queryByText('Performance Lab')).toBeNull();
  });

  it('requests the page named in the URL', () => {
    searchParamsValue = 'page=3';

    render(<PatternLabPage />);

    expect(usePatternContextMock).toHaveBeenCalledWith(expect.anything(), 3);
  });

  it('keeps the pagination visible when a page past the end is empty', () => {
    searchParamsValue = 'page=9';
    usePatternContextMock.mockReturnValue({
      error: null,
      isLoading: false,
      patterns: [],
      pageTotals: EMPTY_PAGE_TOTALS,
    });

    render(<PatternLabPage />);

    expect(screen.getByText('No patterns found')).toBeInTheDocument();
    expect(screen.getByTestId('auto-pagination')).toBeInTheDocument();
  });

  it('hides the pagination while there is nothing to page', () => {
    usePatternContextMock.mockReturnValue({
      error: null,
      isLoading: false,
      patterns: [],
      pageTotals: EMPTY_PAGE_TOTALS,
    });

    render(<PatternLabPage />);

    expect(screen.queryByTestId('auto-pagination')).not.toBeInTheDocument();
  });

  it('hides the pagination while loading and on error', () => {
    usePatternContextMock.mockReturnValue({
      error: null,
      isLoading: true,
      patterns: [],
      pageTotals: EMPTY_PAGE_TOTALS,
    });
    const { rerender } = render(<PatternLabPage />);
    expect(screen.queryByTestId('auto-pagination')).not.toBeInTheDocument();

    usePatternContextMock.mockReturnValue({
      error: 'boom',
      isLoading: false,
      patterns: [],
      pageTotals: EMPTY_PAGE_TOTALS,
    });
    rerender(<PatternLabPage />);
    expect(screen.queryByTestId('auto-pagination')).not.toBeInTheDocument();
  });
  it('renders the totals returned by the pattern query', () => {
    usePatternContextMock.mockReturnValue({
      error: null,
      isLoading: false,
      patterns,
      pageTotals: { totalDocs: 61, totalPages: 5 },
    });
    render(<PatternLabPage />);
    expect(screen.getByTestId('auto-pagination')).toHaveTextContent(
      '61 rows / 5 pages',
    );
  });

  it('counts a single pattern in the singular', () => {
    usePatternContextMock.mockReturnValue({
      error: null,
      isLoading: false,
      patterns: patterns.slice(0, 1),
      pageTotals: { totalDocs: 1, totalPages: 1 },
    });
    render(<PatternLabPage />);

    expect(screen.getByTestId('auto-pagination')).toHaveTextContent(
      /\bpattern\b/,
    );
  });
});
