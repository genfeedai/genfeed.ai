import {
  ContentFormat,
  TurboRewriteJobStatus,
  TurboRunItemStatus,
} from '@genfeedai/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import ReviewGrid from './ReviewGrid';
import {
  getReviewFilterCounts,
  getVisibleReviewItems,
} from './review-grid.helpers';
import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/publishing/approvals',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => path,
  }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const mockItems = [
  {
    turboRunId: 'batch-1',
    caption: 'Draft caption',
    createdAt: '2026-03-09T10:00:00.000Z',
    format: ContentFormat.IMAGE,
    id: 'item-1',
    platform: 'instagram',
    postId: 'post-1',
    status: TurboRunItemStatus.COMPLETED,
  },
];

const baseHandlers = {
  onBulkApprove: vi.fn(),
  onBulkReject: vi.fn(),
  onBulkRewrite: vi.fn(),
  onSelectItem: vi.fn(),
  onToggleSelect: vi.fn(),
};

describe('ReviewGrid', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders a table-only canvas without an inline detail panel', () => {
    render(
      <ReviewGrid
        activeItem={mockItems[0]}
        isActioning={false}
        items={mockItems}
        selectedIds={new Set()}
        {...baseHandlers}
      />,
    );

    expect(screen.getByText('Draft caption')).toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: 'Post' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Select a row or talk to the agent'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Discard batch' }),
    ).not.toBeInTheDocument();
  });

  it('shows the performance label for a public linked post', () => {
    const item = {
      ...mockItems[0],
      postStatus: 'public',
      postTotalViews: 1400,
    };
    render(
      <ReviewGrid
        activeItem={item}
        isActioning={false}
        items={[item]}
        selectedIds={new Set()}
        {...baseHandlers}
      />,
    );

    expect(screen.getByText('Winning')).toBeInTheDocument();
  });

  it('selects the item from the row and links the title to the post page', () => {
    render(
      <ReviewGrid
        activeItem={mockItems[0]}
        isActioning={false}
        items={mockItems}
        selectedIds={new Set()}
        {...baseHandlers}
      />,
    );

    const link = screen.getByRole('link', { name: 'Draft caption' });
    expect(link).toHaveAttribute('href', '/publishing/posts/post-1');

    fireEvent.click(link);
    expect(baseHandlers.onSelectItem).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Draft linked', { exact: false }));
    expect(baseHandlers.onSelectItem).toHaveBeenCalledWith('item-1');
  });

  it('renders the table-owned empty state once when filters hide every item', () => {
    const visibleItems = getVisibleReviewItems(mockItems, ['failed']);

    expect(visibleItems).toHaveLength(0);

    render(
      <ReviewGrid
        activeItem={null}
        isActioning={false}
        items={visibleItems}
        selectedIds={new Set()}
        {...baseHandlers}
      />,
    );

    expect(screen.getByTestId('table-empty')).toBeInTheDocument();
    expect(screen.getAllByText('No items match these filters')).toHaveLength(1);
    expect(screen.queryByText('No items in this view')).not.toBeInTheDocument();
  });

  it('should show bulk actions when items are selected', () => {
    render(
      <ReviewGrid
        activeItem={mockItems[0]}
        isActioning={false}
        items={mockItems}
        selectedIds={new Set(['item-1'])}
        {...baseHandlers}
      />,
    );

    expect(
      screen.getByText((_, element) => element?.textContent === '1 selected'),
    ).toBeInTheDocument();
  });

  it('routes item, selection, and bulk actions', () => {
    const onSelectItem = vi.fn();
    const onToggleSelect = vi.fn();
    const onBulkApprove = vi.fn();
    const onBulkReject = vi.fn();
    const onBulkRewrite = vi.fn();

    render(
      <ReviewGrid
        activeItem={mockItems[0]}
        isActioning={false}
        items={mockItems}
        selectedIds={new Set(['item-1'])}
        onBulkApprove={onBulkApprove}
        onBulkReject={onBulkReject}
        onBulkRewrite={onBulkRewrite}
        onSelectItem={onSelectItem}
        onToggleSelect={onToggleSelect}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Preview post' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Deselect item/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Approve$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Reject$/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Rewrite selected' }));

    expect(onSelectItem).toHaveBeenCalledWith('item-1');
    expect(onToggleSelect).toHaveBeenCalledWith('item-1');
    expect(onBulkApprove).toHaveBeenCalledTimes(1);
    expect(onBulkReject).toHaveBeenCalledTimes(1);
    expect(onBulkRewrite).toHaveBeenCalledTimes(1);
  });

  it('shows selected-row progress and disables decisions while rewriting', () => {
    render(
      <ReviewGrid
        activeItem={mockItems[0]}
        items={mockItems}
        selectedIds={new Set(['item-1'])}
        rewritingIds={new Set(['item-1'])}
        isActioning
        {...baseHandlers}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Rewriting…');
    expect(screen.getByRole('button', { name: /^Approve$/i })).toBeDisabled();
    expect(
      screen.getByRole('checkbox', { name: /Deselect item/i }),
    ).toBeDisabled();
  });

  it('keeps rows outside the running rewrite selectable', () => {
    const otherItem = { ...mockItems[0], id: 'item-2', postId: 'post-2' };
    render(
      <ReviewGrid
        activeItem={mockItems[0]}
        isActioning={false}
        items={[mockItems[0], otherItem]}
        selectedIds={new Set()}
        rewritingIds={new Set(['item-1'])}
        {...baseHandlers}
      />,
    );
    const [rewritingRow, otherRow] = screen.getAllByRole('checkbox', {
      name: /Select item/i,
    });
    expect(rewritingRow).toBeDisabled();
    expect(otherRow).toBeEnabled();
  });

  it('shows in-page rewrite progress with a stop control', () => {
    const onCancel = vi.fn();
    render(
      <ReviewGrid
        activeItem={mockItems[0]}
        isActioning={false}
        items={mockItems}
        selectedIds={new Set(['item-1'])}
        rewriteProgress={{
          isCancelling: false,
          job: {
            turboRunId: 'batch-1',
            completedItemIds: ['item-1'],
            failedItems: [],
            id: 'job-1',
            isCancelRequested: false,
            itemIds: ['item-1', 'item-2'],
            status: TurboRewriteJobStatus.PROCESSING,
          },
          onCancel,
        }}
        {...baseHandlers}
      />,
    );

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Rewrite selected' }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Stop rewrite' }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('counts and filters review statuses', () => {
    const items = [
      { id: 'ready', status: TurboRunItemStatus.COMPLETED },
      {
        id: 'approved',
        reviewDecision: 'approved',
        status: TurboRunItemStatus.COMPLETED,
      },
      { id: 'failed', status: TurboRunItemStatus.FAILED },
    ];

    expect(getReviewFilterCounts(items as never).ready).toBe(1);
    expect(
      getVisibleReviewItems(items as never, ['ready', 'failed']),
    ).toHaveLength(2);
  });
});
