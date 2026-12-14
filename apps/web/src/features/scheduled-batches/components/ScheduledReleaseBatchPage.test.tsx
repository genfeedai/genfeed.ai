import type {
  IScheduledReleaseBatchPost,
  IScheduledReleaseBatchReview,
} from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import ScheduledReleaseBatchPage from './ScheduledReleaseBatchPage';

const mocks = vi.hoisted(() => ({
  review: undefined as IScheduledReleaseBatchReview | undefined,
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm: vi.fn() }) }),
);

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useLocale: () => 'en',
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => path }),
}));

vi.mock('../hooks/use-scheduled-release-batch-review', () => ({
  useScheduledReleaseBatchReview: () => ({
    approve: vi.fn(),
    decline: vi.fn(),
    error: null,
    isDeciding: false,
    isLoading: false,
    refresh: vi.fn(),
    review: mocks.review,
  }),
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    right,
  }: {
    children?: ReactNode;
    right?: ReactNode;
  }) => (
    <main>
      <header data-testid="page-header">{right}</header>
      {children}
    </main>
  ),
}));

// The real Filters menu is a nested dropdown; this one lays its options out so
// a test can pick a day the way the menu would.
vi.mock('@ui/navigation/filter-menu/FilterMenu', () => ({
  default: ({
    facets,
  }: {
    facets: Array<{
      key: string;
      onChange: (value: string) => void;
      options: Array<{ label: string; value: string }>;
      value: string;
    }>;
  }) => (
    <div data-testid="filter-menu">
      {facets.map((facet) =>
        facet.options.map((option) => (
          <button
            key={`${facet.key}-${option.value}`}
            aria-checked={facet.value === option.value}
            onClick={() => facet.onChange(option.value)}
            role="menuitemradio"
            type="button"
          >
            {option.label}
          </button>
        )),
      )}
    </div>
  ),
}));

function post(index: number): IScheduledReleaseBatchPost {
  return {
    accountHandle: 'brand',
    accountLabel: 'Brand account',
    error: null,
    index,
    isRemoved: false,
    media: [],
    platform: 'twitter',
    releaseId: null,
    scheduledAt: `2026-11-1${5 + Math.floor(index / 2)}T0${index % 2 ? 8 : 4}:00:00.000Z`,
    text: `Batch post number ${index + 1}`,
    timezone: 'UTC',
    title: `Post ${index + 1}`,
  };
}

function review(
  posts: IScheduledReleaseBatchPost[],
): IScheduledReleaseBatchReview {
  return {
    approvalId: 'apr-1',
    brandLabel: 'Acme',
    expiresAt: '2026-11-21T08:00:00.000Z',
    posts,
    requestedAt: '2026-11-14T08:00:00.000Z',
    requestedByLabel: 'Vincent',
    status: 'pending',
    total: posts.length,
  };
}

describe('ScheduledReleaseBatchPage', () => {
  it('narrows to one day from the header Filters menu, not a switch in the body', () => {
    mocks.review = review([post(0), post(1), post(2), post(3)]);
    render(<ScheduledReleaseBatchPage approvalId="apr-1" />);

    expect(screen.queryByRole('radiogroup')).toBeNull();
    const header = screen.getByTestId('page-header');
    fireEvent.click(
      within(header).getByRole('menuitemradio', { name: /November 16/ }),
    );

    expect(screen.getByText('Batch post number 3')).toBeInTheDocument();
    expect(screen.queryByText('Batch post number 1')).toBeNull();
  });

  it('leaves the header bare for a batch on a single day', () => {
    mocks.review = review([post(0), post(1)]);
    render(<ScheduledReleaseBatchPage approvalId="apr-1" />);

    expect(screen.queryByTestId('filter-menu')).toBeNull();
  });
});
