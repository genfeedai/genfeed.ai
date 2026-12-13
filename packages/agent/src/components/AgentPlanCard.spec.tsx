import type { AgentProposedPlan } from '@genfeedai/agent/models/agent-chat.model';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import {
  AgentPlanCard,
  EMPTY_PLAN_REVISION_NOTE,
  isPlanAwaitingDecision,
} from './AgentPlanCard';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@genfeedai/agent/components/SafeMarkdown', () => ({
  SafeMarkdown: ({ content }: { content: string }) => <div>{content}</div>,
}));

const plan: AgentProposedPlan = {
  content: '1. Draft the tweets',
  createdAt: '2026-10-28T07:00:00.000Z',
  id: 'plan-1',
  status: 'awaiting_approval',
  updatedAt: '2026-10-28T07:00:00.000Z',
};

function buildDecision(isBusy = false) {
  return {
    isBusy,
    onApprove: vi.fn(),
    onRequestChanges: vi.fn(),
  };
}

describe('AgentPlanCard decision', () => {
  it('approves from inside the card', () => {
    const decision = buildDecision();
    render(<AgentPlanCard decision={decision} plan={plan} />);

    const card = screen.getByTestId('agent-plan-card');
    expect(card).toContainElement(screen.getByTestId('agent-plan-decision'));
    fireEvent.click(screen.getByRole('button', { name: 'approve' }));
    expect(decision.onApprove).toHaveBeenCalledTimes(1);
  });

  it('sends the typed note as the requested change and closes the field', async () => {
    const decision = buildDecision();
    render(<AgentPlanCard decision={decision} plan={plan} />);

    fireEvent.click(screen.getByRole('button', { name: 'requestChanges' }));
    expect(screen.getByRole('button', { name: 'sendChanges' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('revisePlaceholder'), {
      target: { value: '  Make it shorter  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'sendChanges' }));

    expect(decision.onRequestChanges).toHaveBeenCalledWith('Make it shorter');
    await waitFor(() =>
      expect(screen.queryByLabelText('revisePlaceholder')).toBeNull(),
    );
  });

  it('keeps the note when the request was not accepted', async () => {
    const decision = buildDecision();
    decision.onRequestChanges.mockResolvedValue(false);
    render(<AgentPlanCard decision={decision} plan={plan} />);

    fireEvent.click(screen.getByRole('button', { name: 'requestChanges' }));
    fireEvent.change(screen.getByLabelText('revisePlaceholder'), {
      target: { value: 'Make it shorter' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'sendChanges' }));

    await waitFor(() =>
      expect(decision.onRequestChanges).toHaveBeenCalledTimes(1),
    );
    expect(screen.getByLabelText('revisePlaceholder')).toHaveValue(
      'Make it shorter',
    );
  });

  it('drops the note on cancel', () => {
    render(<AgentPlanCard decision={buildDecision()} plan={plan} />);

    fireEvent.click(screen.getByRole('button', { name: 'requestChanges' }));
    fireEvent.change(screen.getByLabelText('revisePlaceholder'), {
      target: { value: 'Shorter' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'requestChanges' }));

    expect(screen.getByLabelText('revisePlaceholder')).toHaveValue('');
  });

  it('locks both actions while a decision is being sent', () => {
    render(<AgentPlanCard decision={buildDecision(true)} plan={plan} />);

    expect(screen.getByRole('button', { name: 'approve' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'requestChanges' }),
    ).toBeDisabled();
  });

  it('offers no decision once the plan is approved or has nothing in it', () => {
    const { rerender } = render(
      <AgentPlanCard
        decision={buildDecision()}
        plan={{ ...plan, status: 'approved' }}
      />,
    );
    expect(screen.queryByTestId('agent-plan-decision')).toBeNull();

    rerender(
      <AgentPlanCard
        decision={buildDecision()}
        plan={{ ...plan, content: '' }}
      />,
    );
    expect(screen.queryByTestId('agent-plan-decision')).toBeNull();
  });
});

describe('AgentPlanCard empty plan', () => {
  const emptyPlan: AgentProposedPlan = { ...plan, content: '' };

  it('offers to draft an empty plan again instead of a dead approval', () => {
    const decision = buildDecision();
    render(<AgentPlanCard decision={decision} plan={emptyPlan} />);

    expect(screen.getByText('empty')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'approve' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'draftAgain' }));
    expect(decision.onRequestChanges).toHaveBeenCalledWith(
      EMPTY_PLAN_REVISION_NOTE,
    );
  });

  it('offers nothing when the empty plan is no longer awaiting review', () => {
    render(
      <AgentPlanCard
        decision={buildDecision()}
        plan={{ ...emptyPlan, status: 'superseded' }}
      />,
    );

    expect(screen.queryByRole('button', { name: 'draftAgain' })).toBeNull();
  });
});

describe('AgentPlanCard placement', () => {
  it('renders in the transcript by default', () => {
    render(<AgentPlanCard decision={buildDecision()} plan={plan} />);

    expect(screen.getByTestId('agent-plan-card')).toHaveAttribute(
      'data-placement',
      'thread',
    );
    expect(screen.queryByTestId('agent-plan-dock')).toBeNull();
  });

  it('keeps the decision reachable when docked on the prompt bar', () => {
    const decision = buildDecision();
    render(<AgentPlanCard decision={decision} placement="dock" plan={plan} />);

    const card = screen.getByTestId('agent-plan-card');
    expect(screen.getByTestId('agent-plan-dock')).toContainElement(card);
    expect(card).toHaveAttribute('data-placement', 'dock');
    fireEvent.click(screen.getByRole('button', { name: 'approve' }));
    expect(decision.onApprove).toHaveBeenCalledTimes(1);
  });
});

describe('AgentPlanCard docked collapse', () => {
  it('hides the plan body behind the chevron and keeps the decision in the header', () => {
    const decision = buildDecision();
    render(<AgentPlanCard decision={decision} placement="dock" plan={plan} />);

    const card = screen.getByTestId('agent-plan-card');
    const toggle = screen.getByTestId('agent-plan-toggle');
    expect(card).toHaveAttribute('data-collapsed', 'false');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAccessibleName('hidePlan');
    expect(screen.getByTestId('agent-plan-summary')).toBeEmptyDOMElement();

    fireEvent.click(toggle);

    expect(card).toHaveAttribute('data-collapsed', 'true');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAccessibleName('showPlan');
    expect(screen.queryByText('1. Draft the tweets')).toBeNull();
    expect(screen.getByTestId('agent-plan-summary')).toHaveTextContent(
      'Draft the tweets',
    );
    fireEvent.click(screen.getByRole('button', { name: 'approve' }));
    expect(decision.onApprove).toHaveBeenCalledTimes(1);

    fireEvent.click(toggle);
    expect(card).toHaveAttribute('data-collapsed', 'false');
    expect(screen.getByText('1. Draft the tweets')).toBeInTheDocument();
  });

  it('opens the plan when changes are requested from the collapsed header', () => {
    render(
      <AgentPlanCard decision={buildDecision()} placement="dock" plan={plan} />,
    );

    fireEvent.click(screen.getByTestId('agent-plan-toggle'));
    fireEvent.click(screen.getByRole('button', { name: 'requestChanges' }));

    expect(screen.getByTestId('agent-plan-card')).toHaveAttribute(
      'data-collapsed',
      'false',
    );
    expect(screen.getByLabelText('revisePlaceholder')).toBeInTheDocument();
  });

  it('keeps the plan open while a change note is being written', () => {
    render(
      <AgentPlanCard decision={buildDecision()} placement="dock" plan={plan} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'requestChanges' }));

    const toggle = screen.getByTestId('agent-plan-toggle');
    expect(toggle).toBeDisabled();
    fireEvent.click(toggle);
    expect(screen.getByTestId('agent-plan-card')).toHaveAttribute(
      'data-collapsed',
      'false',
    );
    expect(screen.getByLabelText('revisePlaceholder')).toBeInTheDocument();
  });

  it('offers no collapse toggle in the transcript', () => {
    render(<AgentPlanCard decision={buildDecision()} plan={plan} />);

    expect(screen.queryByTestId('agent-plan-toggle')).toBeNull();
  });
});

describe('isPlanAwaitingDecision', () => {
  it('is true only for a plan awaiting review with a decision to make', () => {
    const decision = buildDecision();

    expect(isPlanAwaitingDecision(plan, decision)).toBe(true);
    expect(isPlanAwaitingDecision(plan, undefined)).toBe(false);
    expect(isPlanAwaitingDecision(null, decision)).toBe(false);
    expect(
      isPlanAwaitingDecision({ ...plan, status: 'approved' }, decision),
    ).toBe(false);
    expect(
      isPlanAwaitingDecision({ ...plan, status: undefined }, decision),
    ).toBe(true);
  });
});
