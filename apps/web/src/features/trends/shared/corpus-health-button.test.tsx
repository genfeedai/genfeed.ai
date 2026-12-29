import type { TrendCorpusFreshnessHealth } from '@props/trends/trends-page.props';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import CorpusHealthButton from './corpus-health-button';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const emptyHealth: TrendCorpusFreshnessHealth = {
  generatedAt: '2026-09-05T10:00:00Z',
  providerFailures: [],
  segments: [],
  status: 'empty',
  summary: {
    activeTrends: 0,
    failingProviders: 0,
    freshSegments: 0,
    platforms: [],
    referenceRecords: 0,
    staleSegments: 0,
    totalSegments: 0,
  },
};

describe('CorpusHealthButton', () => {
  const successful = {
    platform: 'tiktok',
    dataset: 'videos' as const,
    scope: 'global' as const,
    outcome: 'fallback_available' as const,
    reason: null,
    completedAt: '2026-10-08T12:00:00Z',
    lastAttemptAt: '2026-10-08T11:59:00Z',
    lastSuccessfulRefreshAt: '2026-10-08T12:00:00Z',
  };

  function openDialog() {
    fireEvent.click(screen.getByRole('button'));
    return screen.getByRole('dialog', { name: 'Source health' });
  }

  it('offers a calm state from the "..." menu on a phone', async () => {
    const user = userEvent.setup();
    render(<CorpusHealthButton health={emptyHealth} isInMenu />);

    expect(
      screen.queryByRole('button', { name: 'No collection recorded' }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Source health' }),
    );
    expect(
      screen.getByRole('dialog', { name: 'Source health' }),
    ).toBeInTheDocument();
  });

  it('keeps a warning on the title row on a phone', () => {
    render(<CorpusHealthButton isInMenu isUnavailable />);

    expect(
      screen.queryByRole('button', { name: 'More actions' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Unavailable' }),
    ).toBeInTheDocument();
  });

  it('never labels an unrecorded empty corpus healthy', () => {
    render(
      <CorpusHealthButton
        health={emptyHealth}
        selectedPlatforms={['tiktok']}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'No collection recorded' }),
    ).toBeInTheDocument();
    const dialog = openDialog();
    expect(within(dialog).getByText('TikTok')).toBeInTheDocument();
    expect(within(dialog).getByText('Not recorded')).toBeInTheDocument();
    expect(screen.queryByText(/healthy/)).not.toBeInTheDocument();
  });

  it('keeps account failures out of global market health and shows collection without requiring preview references', () => {
    render(
      <CorpusHealthButton
        scope="global"
        health={{
          ...emptyHealth,
          refreshHealth: [
            successful,
            {
              ...successful,
              scope: 'scoped',
              dataset: 'trends',
              outcome: 'native_failed',
              reason: 'authentication_required',
            },
          ],
        }}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Sources healthy' }),
    ).toBeInTheDocument();
    const dialog = openDialog();
    expect(within(dialog).getByText('Available')).toBeInTheDocument();
    expect(screen.queryByText(/Reconnect/)).not.toBeInTheDocument();
    expect(
      within(dialog).getByText(/2026-10-08 12:00 UTC/),
    ).toBeInTheDocument();
  });

  it('warns on the button and explains the failure in the dialog', () => {
    render(
      <CorpusHealthButton
        health={{
          ...emptyHealth,
          refreshHealth: [
            successful,
            {
              ...successful,
              dataset: 'sounds',
              outcome: 'fallback_failed',
              reason: 'budget_exhausted',
              lastSuccessfulRefreshAt: null,
            },
          ],
        }}
      />,
    );
    expect(
      screen.getByRole('button', { name: '1 platform degraded' }),
    ).toBeInTheDocument();
    const dialog = openDialog();
    expect(within(dialog).getByText('Available')).toBeInTheDocument();
    expect(within(dialog).getByText('Degraded')).toBeInTheDocument();
    expect(within(dialog).getByText(/Provider credits/)).toBeInTheDocument();
  });

  it('filters receipt details to the selected platforms', () => {
    render(
      <CorpusHealthButton
        selectedPlatforms={['youtube']}
        health={{
          ...emptyHealth,
          refreshHealth: [successful, { ...successful, platform: 'youtube' }],
        }}
      />,
    );
    const dialog = openDialog();
    expect(within(dialog).queryByText('TikTok')).not.toBeInTheDocument();
    expect(within(dialog).getByText('YouTube')).toBeInTheDocument();
  });

  it('hides preview coverage when all failures belong to unselected platforms', () => {
    render(
      <CorpusHealthButton
        selectedPlatforms={['youtube']}
        health={{
          ...emptyHealth,
          providerFailures: [
            {
              platform: 'tiktok',
              provider: 'apify',
              reason: 'fallback_source_preview',
              message: '',
              retryAction: '',
              affectedTrendCount: 1,
              severity: 'warning',
            },
          ],
        }}
      />,
    );
    openDialog();
    expect(
      screen.queryByText('Source preview coverage'),
    ).not.toBeInTheDocument();
  });

  it('separates preview coverage from provider health and never prints raw errors', () => {
    render(
      <CorpusHealthButton
        health={{
          ...emptyHealth,
          refreshHealth: [successful],
          providerFailures: [
            {
              platform: 'tiktok',
              provider: 'apify',
              reason: 'fallback_source_preview',
              message: 'secret raw provider error',
              retryAction: 'secret action',
              affectedTrendCount: 2,
              severity: 'warning',
            },
          ],
        }}
      />,
    );
    const dialog = openDialog();
    expect(
      within(dialog).getByText('Source preview coverage'),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Source previews use fallback data/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/secret/)).not.toBeInTheDocument();
  });

  it('says so when the health request failed', () => {
    render(<CorpusHealthButton health={null} isUnavailable />);
    expect(
      screen.getByRole('button', { name: 'Unavailable' }),
    ).toBeInTheDocument();
    const dialog = openDialog();
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Collection health could not be loaded',
    );
  });
});
