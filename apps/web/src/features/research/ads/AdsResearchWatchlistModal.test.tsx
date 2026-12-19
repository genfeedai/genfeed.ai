import type { ResearchScanStatus } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdsResearchWatchlistModal } from './AdsResearchWatchlistModal';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useFormatter: () => ({ dateTime: (value: Date) => value.toISOString() }),
    useTranslations: translateFromCatalog,
  };
});

const scanStatus: ResearchScanStatus = {
  hasPlan: true,
  library: 'ads',
  limit: null,
  nextAvailableAt: null,
  remaining: null,
  used: 0,
};

function renderModal(status?: ResearchScanStatus) {
  const onOpenChange = vi.fn();
  render(
    <AdsResearchWatchlistModal
      advertisers={[]}
      isAdding={false}
      isLoading={false}
      isOpen
      onAdd={vi.fn()}
      onOpenChange={onOpenChange}
      onPoll={vi.fn()}
      onRemove={vi.fn()}
      readiness={[]}
      scanStatus={status}
    />,
  );
  return { onOpenChange };
}

describe('AdsResearchWatchlistModal', () => {
  it('puts the close button in one row with the title and the scan balance', () => {
    const { onOpenChange } = renderModal(scanStatus);
    const close = screen.getByRole('button', { name: 'Close' });
    const title = screen.getByRole('heading', { name: 'Watched competitors' });

    expect(close.previousElementSibling).toContainElement(title);
    expect(close.previousElementSibling).toContainElement(
      screen.getByTestId('research-scan-badge'),
    );
    fireEvent.click(close);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('aligns the title and description left beside the scan balance on phones', () => {
    renderModal(scanStatus);
    const descriptionId = screen
      .getByRole('dialog')
      .getAttribute('aria-describedby');
    const header = document.getElementById(descriptionId ?? '')?.parentElement;

    expect(header).toHaveClass('text-left');
    expect(header).not.toHaveClass('text-center');
  });

  it('closes from its one close button without a scan balance', () => {
    const { onOpenChange } = renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
