import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AgentLimitsSection from './AgentLimitsSection';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

const brand = vi.hoisted(() => ({ settings: null as unknown }));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => brand,
}));

const strategy = {
  dailyCreditBudget: 100,
  postsPerWeek: 7,
  runFrequency: 'daily',
  weeklyCreditBudget: 700,
};

describe('AgentLimitsSection', () => {
  beforeEach(() => {
    brand.settings = null;
  });

  it('shows how often the agent runs, posts and spends', () => {
    render(<AgentLimitsSection hasOwnCadence={false} strategy={strategy} />);

    expect(screen.getByTestId('agent-limits')).toHaveTextContent(
      'RunsEvery day·Posts a week7·Posts a day1·Spending a day$1·Spending a week$7',
    );
  });

  it('shows the own ceiling, reserve and videos of an agent instead of a day share', () => {
    render(
      <AgentLimitsSection
        hasOwnCadence
        strategy={{
          ...strategy,
          publishingCeilingPerWeek: 12,
          readyDraftReserve: 5,
          videosPerDay: 2,
        }}
      />,
    );

    expect(screen.getByTestId('agent-limits')).toHaveTextContent(
      'RunsEvery day·Posts a week7·Published a week14·Drafts kept ready5·Videos a day2·Spending a day$1·Spending a week$7',
    );
  });

  it('leaves out spending that nothing limits', () => {
    render(
      <AgentLimitsSection
        hasOwnCadence={false}
        strategy={{ ...strategy, dailyCreditBudget: 0, weeklyCreditBudget: 0 }}
      />,
    );

    expect(screen.getByTestId('agent-limits')).not.toHaveTextContent(
      'Spending',
    );
  });

  it("shows the organization's daily cap when it is the lower one", () => {
    brand.settings = {
      agentPolicy: { creditGovernance: { agentDailyCreditCap: 50 } },
    };
    render(<AgentLimitsSection hasOwnCadence={false} strategy={strategy} />);

    expect(screen.getByTestId('agent-limits')).toHaveTextContent(
      'Spending a day$0.50·Spending a week$7',
    );
  });
});
