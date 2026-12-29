import { TurboRunCard } from '@genfeedai/agent/components/TurboRunCard';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  estimateTurboRunCredits,
  resolveTurboRunPricingOptions,
} from '@genfeedai/contracts/constants';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const NOT_ENOUGH = 'Not enough usage left';

// Priced through the shared resolver, the same flags the server charge uses,
// so a drift between the warning and the bill fails here.
function estimate(count: number, platforms: string[]): number {
  return estimateTurboRunCredits(
    { count, platforms },
    resolveTurboRunPricingOptions({ hasMediaGeneration: false }),
  );
}

function renderCard(
  overrides: { creditEstimate?: number; turboRunCount?: number } = {},
) {
  return render(
    <TurboRunCard
      action={{
        id: 'run-form-1',
        platforms: ['twitter'],
        title: 'Turbo run',
        turboRunCount: 20,
        type: 'turbo_run_card',
        ...overrides,
      }}
    />,
  );
}

describe('TurboRunCard', () => {
  afterEach(() => {
    useAgentChatStore.setState({ creditsRemaining: null });
  });

  it('shows no cost for an ordinary run', () => {
    useAgentChatStore.setState({ creditsRemaining: 100_000 });
    const { container } = renderCard();

    expect(container.textContent).not.toMatch(/credit|billed|left/i);
  });

  it('warns about a run that takes a large share of what is left, without a credit number', () => {
    useAgentChatStore.setState({
      creditsRemaining: estimate(20, ['twitter']) * 2,
    });
    const { container } = renderCard();

    expect(screen.getByText(/50%/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/credit/i);
  });

  it('honors an explicit creditEstimate only while inputs match the suggestion', async () => {
    const user = userEvent.setup();
    useAgentChatStore.setState({
      creditsRemaining: estimate(5, ['twitter']) * 2,
    });
    renderCard({ creditEstimate: 0 });

    expect(screen.queryByText(/%.*left/i)).not.toBeInTheDocument();

    const countInput = screen.getByLabelText(/Number of items/i);
    await user.clear(countInput);
    await user.type(countInput, '5');

    expect(screen.getByText(/50%/)).toBeInTheDocument();
  });

  it('submits the selected count and platforms', async () => {
    const user = userEvent.setup();
    const onGenerate = vi.fn();

    render(
      <TurboRunCard
        action={{
          turboRunCount: 5,
          id: 'run-form-3',
          platforms: ['twitter'],
          title: 'Turbo run',
          type: 'turbo_run_card',
        }}
        onGenerate={onGenerate}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Generate/i }));

    expect(onGenerate).toHaveBeenCalledWith({
      count: 5,
      platforms: ['twitter'],
    });
  });

  it('recomputes the warning when the platform selection leaves the suggestion (#2696)', async () => {
    const user = userEvent.setup();
    useAgentChatStore.setState({
      creditsRemaining: estimate(10, ['twitter', 'instagram']) - 1,
    });
    renderCard({ creditEstimate: 0, turboRunCount: 10 });

    expect(screen.queryByText(NOT_ENOUGH)).not.toBeInTheDocument();

    // Adding Instagram makes the selection differ from the suggested set.
    await user.click(screen.getByText('Instagram'));

    expect(screen.getByText(NOT_ENOUGH)).toBeInTheDocument();
  });
});
