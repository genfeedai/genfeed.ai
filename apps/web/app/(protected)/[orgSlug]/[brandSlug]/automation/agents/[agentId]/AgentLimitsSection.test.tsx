import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AgentLimitsSection from './AgentLimitsSection';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

const strategy = {
  dailyCreditBudget: 100,
  postsPerWeek: 7,
  runFrequency: 'daily',
  weeklyCreditBudget: 700,
};

describe('AgentLimitsSection', () => {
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
      'RunsEvery day·Posts a week7·Published a week12·Drafts kept ready5·Videos a day2·Spending a day$1·Spending a week$7',
    );
  });
});
