import type {
  IEconomicsCostReport,
  IProviderBalance,
} from '@genfeedai/contracts/interfaces';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import EconomicsCostsReport from './costs-report';

const report: IEconomicsCostReport = {
  daily: [{ date: '2026-09-02', llmCostUsd: 1.5, mediaCostUsd: 0.5 }],
  from: '2026-09-01',
  mediaCategories: [
    {
      category: 'IMAGE',
      costPerGenerationUsd: 0.25,
      costUsd: 0.5,
      generations: 3,
      pricedGenerations: 2,
    },
    {
      category: 'VIDEO',
      costPerGenerationUsd: null,
      costUsd: 0,
      generations: 1,
      pricedGenerations: 0,
    },
  ],
  models: [
    {
      averageCostUsd: 0.3,
      byokCalls: 0,
      calls: 5,
      completionTokens: 2_000,
      costUsd: 1.5,
      kind: 'llm',
      model: 'anthropic/claude-sonnet-5',
      promptTokens: 10_000,
      provider: 'openrouter',
      unpricedCalls: 0,
    },
    {
      averageCostUsd: 0.5,
      byokCalls: 0,
      calls: 1,
      completionTokens: 0,
      costUsd: 0.5,
      kind: 'media',
      model: 'black-forest-labs/flux-schnell',
      promptTokens: 0,
      provider: 'replicate',
      unpricedCalls: 2,
    },
  ],
  to: '2026-09-30',
  totals: {
    byokCalls: 3,
    costPerGenerationUsd: 0.25,
    generationCreditValueUsd: 1.5,
    llmCalls: 5,
    llmCostPerCompletionUsd: 0.25,
    llmCostUsd: 1.5,
    marginPerGenerationUsd: 0.33,
    mediaChargedGenerations: 3,
    mediaCostUsd: 0.5,
    mediaGenerations: 4,
    mediaPricedGenerations: 2,
    nonByokCalls: 6,
    providerCostUsd: 2,
    topModelsCostSharePercent: 100,
    unpricedCalls: 2,
    unpricedSharePercent: 33.3,
  },
};

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

const { getCosts } = vi.hoisted(() => ({ getCosts: vi.fn() }));

function providers(refresh: boolean): IProviderBalance[] {
  const base = {
    checkedAt: '2026-11-02T10:42:00.000Z',
    estimatedSpendUsd: null,
    lastRefusalAt: null,
    lastSuccessAt: null,
    balance: null,
    unit: null,
  };
  return [
    {
      ...base,
      provider: 'replicate',
      name: 'Replicate',
      status: refresh ? 'out-of-credit' : 'unavailable',
      lastRefusalAt: refresh ? '2026-11-02T10:51:00.000Z' : null,
      refusalSince: refresh ? base.checkedAt : null,
      reason: 'Balance not available from Replicate',
    },
    {
      ...base,
      provider: 'hedra',
      name: 'Hedra',
      status: 'ok',
      reason: 'Balance above threshold',
      balance: 32,
      unit: 'USD',
    },
    {
      ...base,
      provider: 'twitter',
      name: 'X',
      status: 'low',
      reason: 'At or below 5 USD',
      balance: 3.75,
      unit: 'USD',
    },
    {
      ...base,
      provider: 'openrouter',
      name: 'OpenRouter',
      status: 'error',
      reason: 'Key rejected',
    },
    {
      ...base,
      provider: 'fal',
      name: 'fal.ai',
      status: refresh ? 'ok' : 'low',
      reason: refresh ? 'Balance above threshold' : 'At or below 10 USD',
      balance: refresh ? 42 : 3,
      unit: 'USD',
    },
    {
      ...base,
      provider: 'heygen',
      name: 'HeyGen',
      status: 'out-of-credit',
      reason: 'No remaining balance',
      balance: 0,
      unit: 'credits',
    },
  ];
}

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    getCosts,
    getProviderBalances: async (refresh: boolean) => ({
      providers: providers(refresh),
    }),
  }),
}));

async function renderCosts() {
  getCosts.mockResolvedValue(report);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  render(
    <QueryClientProvider client={client}>
      <EconomicsCostsReport />
    </QueryClientProvider>,
  );
  await screen.findByText('anthropic/claude-sonnet-5');
  return screen.findByRole('table', { name: 'Platform provider balances' });
}

vi.mock('@/components/analytics/charts/series/series-chart', () => ({
  SeriesChart: ({ ariaLabel }: { ariaLabel: string }) => (
    <div role="img" aria-label={ariaLabel} />
  ),
}));

describe('EconomicsCostsReport', () => {
  it('puts KPIs before balances and refreshes both with a single button', async () => {
    const table = await renderCosts();
    const kpis = screen.getByTestId('metric-card-grid');
    expect(
      kpis.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(kpis).toHaveTextContent('$2.00');
    expect(table).toHaveTextContent('$3.00');
    getCosts.mockResolvedValue({
      ...report,
      totals: { ...report.totals, providerCostUsd: 9 },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Refresh/ }));
    expect(await within(kpis).findByText('$9.00')).toBeInTheDocument();
    expect(await within(table).findByText('$42.00')).toBeInTheDocument();
    expect(table).toHaveTextContent(
      'Refused for credit since Nov 2, 10:42 UTC',
    );
  });

  it('orders providers by urgency and keeps unavailable rows collapsed without a second refresh', async () => {
    const table = await renderCosts();
    expect(
      within(table)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['HeyGen', 'X', 'fal.ai', 'OpenRouter', 'Hedra']);
    expect(
      within(table).getByRole('link', { name: 'Open X billing' }),
    ).toHaveAttribute('href', 'https://console.x.com');
    expect(screen.getAllByRole('button', { name: /^Refresh/ })).toHaveLength(1);
    expect(
      screen.queryByRole('link', { name: 'Open Replicate billing' }),
    ).not.toBeInTheDocument();
    const group = screen.getByRole('button', {
      name: 'Balance not available (1)',
    });
    expect(group).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(group);
    expect(
      await screen.findByRole('link', { name: 'Open Replicate billing' }),
    ).toBeInTheDocument();
  });

  it('shows cost per model with tokens, and flags unpriced calls', async () => {
    await renderCosts();

    const llmRow = screen
      .getByText('anthropic/claude-sonnet-5')
      .closest('tr') as HTMLElement;
    const llm = within(llmRow);
    expect(llm.getByText('openrouter')).toBeInTheDocument();
    expect(llm.getByText('10,000 / 2,000')).toBeInTheDocument();
    expect(llm.getByText('$1.50')).toBeInTheDocument();

    const mediaRow = screen
      .getByText('black-forest-labs/flux-schnell')
      .closest('tr') as HTMLElement;
    expect(within(mediaRow).getByText('2')).toBeInTheDocument();
    expect(screen.getByText('IMAGE')).toBeInTheDocument();
  });

  it('shows cost per generation as a tile and per media type, with a dash when nothing was priced', async () => {
    await renderCosts();

    const tile = screen
      .getByText('Cost per generation', { selector: 'p' })
      .closest('[data-testid="metric-card"]') as HTMLElement;
    expect(within(tile).getByText('$0.25')).toBeInTheDocument();

    const imageRow = screen.getByText('IMAGE').closest('tr') as HTMLElement;
    expect(within(imageRow).getByText('$0.25')).toBeInTheDocument();
    const videoRow = screen.getByText('VIDEO').closest('tr') as HTMLElement;
    expect(within(videoRow).getByText('-')).toBeInTheDocument();
  });

  it('shows margin per generation as a tile', async () => {
    await renderCosts();

    const tile = screen
      .getByText('Margin per generation', { selector: 'p' })
      .closest('[data-testid="metric-card"]') as HTMLElement;
    expect(within(tile).getByText('$0.33')).toBeInTheDocument();
  });

  it('shows LLM cost per completion, the top model cost share and the unpriced share as tiles', async () => {
    await renderCosts();

    const tileValue = (label: string) =>
      within(
        screen
          .getByText(label, { selector: 'p' })
          .closest('[data-testid="metric-card"]') as HTMLElement,
      );
    expect(
      tileValue('LLM cost per completion').getByText('$0.25'),
    ).toBeInTheDocument();
    expect(
      tileValue('Cost share of top 3 models').getByText('100.0%'),
    ).toBeInTheDocument();
    expect(
      tileValue('Unpriced share of calls').getByText('33.3%'),
    ).toBeInTheDocument();
  });

  it('counts unpriced calls on a tile that holds only a value and a label', async () => {
    await renderCosts();

    expect(screen.getByText('Unpriced calls')).toBeInTheDocument();
    expect(screen.queryByText(/BYOK calls are free/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Recorded at \$0/)).not.toBeInTheDocument();
  });
});
