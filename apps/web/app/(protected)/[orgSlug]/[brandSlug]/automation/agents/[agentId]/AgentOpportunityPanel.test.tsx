import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AgentOpportunityPanel from './AgentOpportunityPanel';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/brand/automation/agents/agent-1',
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

describe('AgentOpportunityPanel', () => {
  it.each([
    [1, '1 opportunity'],
    [2, '2 opportunities'],
  ])('counts %i open as "%s"', (totalDocs, total) => {
    render(
      <AgentOpportunityPanel
        isOpportunitiesLoading={false}
        opportunities={[]}
        pageTotals={{ totalDocs, totalPages: 1 }}
        requestedOpportunityId="opportunity-1"
        selectedOpportunity={null}
      />,
    );

    expect(screen.getByText(total)).toBeInTheDocument();
  });
});
