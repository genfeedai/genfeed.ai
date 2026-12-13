import {
  AdsPlatform,
  type AdWatchedAdvertiser,
  type AdWatchlistPlatformReadiness,
} from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AdsResearchWatchlistPanel } from './AdsResearchWatchlistPanel';
import '@testing-library/jest-dom/vitest';

vi.mock('@ui/primitives/alert', () => ({
  Alert: ({ children }: { children?: ReactNode }) => (
    <div role="alert">{children}</div>
  ),
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({
    ariaLabel,
    children,
    disabled,
    onClick,
  }: {
    ariaLabel?: string;
    children?: ReactNode;
    disabled?: boolean;
    onClick?: () => void;
  }) => (
    <button
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  ),
}));

vi.mock('@ui/primitives/input', () => ({
  Input: (props: Record<string, unknown>) => <input {...props} />,
}));

vi.mock('@ui/primitives/select', () => ({
  Select: ({
    children,
    value,
    onValueChange,
  }: {
    children?: ReactNode;
    value?: string;
    onValueChange?: (value: string) => void;
  }) => (
    <div data-testid="select" data-value={value}>
      <button onClick={() => onValueChange?.('youtube')} type="button">
        Choose YouTube
      </button>
      {children}
    </div>
  ),
  SelectContent: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
  SelectItem: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SelectTrigger: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
  SelectValue: () => null,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const readiness: AdWatchlistPlatformReadiness[] = [
  {
    available: true,
    blockers: [],
    documentationUrl: 'https://www.facebook.com/ads/library/',
    platform: AdsPlatform.META,
    provider: 'meta_ad_library',
    status: 'available',
  },
  {
    available: false,
    blockers: ['google_ads_transparency_contract_fixtures_missing'],
    documentationUrl: 'https://adstransparency.google.com/',
    platform: AdsPlatform.GOOGLE,
    provider: 'google_ads_transparency_center',
    status: 'unavailable',
  },
  {
    available: false,
    blockers: ['x_ads_repository_entitlement_not_confirmed'],
    documentationUrl: 'https://ads.x.com/ads-repository',
    platform: AdsPlatform.X,
    provider: 'x_ads_repository',
    status: 'unavailable',
  },
];

const advertisers: AdWatchedAdvertiser[] = [
  {
    advertiserHandle: 'nike',
    advertiserName: 'Nike',
    freshnessState: 'fresh',
    id: 'watched-1',
    lastSnapshotRecordCount: 12,
    lastSuccessfulAt: '2026-08-24T10:00:00.000Z',
    platform: AdsPlatform.META,
  },
  {
    advertiserHandle: 'adidas',
    freshnessState: 'unavailable',
    id: 'watched-2',
    lastAttemptedAt: '2026-08-24T09:00:00.000Z',
    lastIngestionErrorCode: 'paid_creative_apify_token_missing',
    platform: AdsPlatform.TIKTOK,
  },
];

function renderPanel(
  overrides: Partial<Parameters<typeof AdsResearchWatchlistPanel>[0]> = {},
) {
  const onAdd = vi.fn();
  const onPoll = vi.fn();
  const onRemove = vi.fn();

  render(
    <AdsResearchWatchlistPanel
      advertisers={advertisers}
      isAdding={false}
      isLoading={false}
      readiness={readiness}
      onAdd={onAdd}
      onPoll={onPoll}
      onRemove={onRemove}
      {...overrides}
    />,
  );

  return { onAdd, onPoll, onRemove };
}

describe('AdsResearchWatchlistPanel', () => {
  it('watches a competitor on the platform the operator picked (#3537)', () => {
    const { onAdd } = renderPanel();

    fireEvent.change(screen.getByLabelText('Advertiser handle'), {
      target: { value: '@allbirds' },
    });
    fireEvent.click(screen.getByText('Choose YouTube'));
    fireEvent.click(screen.getByText('Watch competitor'));

    expect(onAdd).toHaveBeenCalledWith({
      advertiserHandle: '@allbirds',
      platform: 'youtube',
    });
  });

  it('names the archives it cannot poll instead of showing an empty list (#3537)', () => {
    renderPanel();

    expect(screen.getByText('Archives we cannot poll yet')).toBeInTheDocument();
    expect(screen.getByText(/Google publishes no ad API/)).toBeInTheDocument();
    expect(
      screen.getByText(/no confirmed X Ads Repository entitlement/),
    ).toBeInTheDocument();
  });

  it('surfaces the ingestion error that starved a watched competitor (#3537)', () => {
    renderPanel();

    expect(screen.getByText('Nike')).toBeInTheDocument();
    expect(screen.getByText('12 creatives')).toBeInTheDocument();
    expect(screen.getByText('Last poll blocked')).toBeInTheDocument();
    expect(
      screen.getByText(
        'The archive scraper credential is not configured on this deployment.',
      ),
    ).toBeInTheDocument();
  });

  it('tells a never-polled competitor apart from one whose poll was blocked', () => {
    renderPanel({
      advertisers: [
        {
          advertiserHandle: 'argil.ai',
          freshnessState: 'unavailable',
          id: 'watched-3',
          platform: AdsPlatform.META,
        },
      ],
    });

    expect(screen.getByText('Not polled yet')).toBeInTheDocument();
  });

  it('polls one competitor on demand', () => {
    const { onPoll } = renderPanel();

    fireEvent.click(screen.getByLabelText('Poll adidas now'));

    expect(onPoll).toHaveBeenCalledWith('watched-2');
  });

  it('disables polling while that competitor is busy', () => {
    renderPanel({ busyId: 'watched-2' });

    expect(screen.getByLabelText('Poll adidas now')).toBeDisabled();
    expect(screen.getByLabelText('Poll nike now')).toBeEnabled();
  });

  it('tells the operator an unconfirmed collection start is safe to retry (#5212)', () => {
    renderPanel({
      advertisers: advertisers.map((advertiser) =>
        advertiser.id === 'watched-2'
          ? {
              ...advertiser,
              lastIngestionErrorCode: 'research_collection_start_unreconciled',
            }
          : advertiser,
      ),
    });

    expect(
      screen.getByText(/couldn't confirm whether this collection started/),
    ).toBeInTheDocument();
  });

  it('explains a competitor watched on a platform the archive cannot collect', () => {
    renderPanel({
      advertisers: advertisers.map((advertiser) =>
        advertiser.id === 'watched-2'
          ? {
              ...advertiser,
              lastIngestionErrorCode: 'paid_creative_platform_unsupported',
            }
          : advertiser,
      ),
    });

    expect(
      screen.getByText(/Ads from this platform cannot be collected/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('paid_creative_platform_unsupported'),
    ).not.toBeInTheDocument();
  });

  it('uses the singular label for one captured creative (#3537)', () => {
    renderPanel({
      advertisers: advertisers.map((advertiser) =>
        advertiser.id === 'watched-1'
          ? { ...advertiser, lastSnapshotRecordCount: 1 }
          : advertiser,
      ),
    });

    expect(screen.getByText('1 creative')).toBeInTheDocument();
  });

  it('falls back to the raw blocker code when it has no wording yet (#3537)', () => {
    renderPanel({
      readiness: [
        {
          available: false,
          blockers: ['some_unmapped_future_blocker'],
          documentationUrl: 'https://example.com/',
          platform: AdsPlatform.TIKTOK,
          provider: 'tiktok_creative_center',
          status: 'unavailable',
        },
      ],
    });

    expect(
      screen.getByText(/some_unmapped_future_blocker/),
    ).toBeInTheDocument();
  });

  it('stops watching a competitor by id (#3537)', () => {
    const { onRemove } = renderPanel();

    fireEvent.click(screen.getByLabelText('Stop watching adidas'));

    expect(onRemove).toHaveBeenCalledWith('watched-2');
  });

  it('disables the row action while its removal is in flight (#3537)', () => {
    renderPanel({ busyId: 'watched-1' });

    expect(screen.getByLabelText('Stop watching nike')).toBeDisabled();
    expect(screen.getByLabelText('Stop watching adidas')).not.toBeDisabled();
  });

  it('reports why nothing loaded rather than reading as no competitors (#3537)', () => {
    renderPanel({
      advertisers: [],
      loadError: 'Request failed with status 500',
    });

    expect(
      screen.getByText('Request failed with status 500'),
    ).toBeInTheDocument();
  });

  it('offers the competitors the brand already names, one click each', () => {
    const { onAdd } = renderPanel({ suggestions: ['Arcads', 'Argil'] });

    expect(screen.getByText('Suggested from your brand')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Watch Argil' }));

    expect(onAdd).toHaveBeenCalledWith({
      advertiserHandle: 'Argil',
      platform: 'meta',
    });
  });

  it('watches every suggestion at once on the picked platform', () => {
    const { onAdd } = renderPanel({ suggestions: ['Arcads', 'Argil'] });

    fireEvent.click(screen.getByText('Choose YouTube'));
    fireEvent.click(screen.getByRole('button', { name: 'Watch all' }));

    expect(onAdd.mock.calls.map(([input]) => input)).toEqual([
      { advertiserHandle: 'Arcads', platform: 'youtube' },
      { advertiserHandle: 'Argil', platform: 'youtube' },
    ]);
  });

  it('shows no suggestion block when the brand names no competitor', () => {
    renderPanel({ suggestions: [] });

    expect(
      screen.queryByTestId('watchlist-suggestions'),
    ).not.toBeInTheDocument();
  });
});
