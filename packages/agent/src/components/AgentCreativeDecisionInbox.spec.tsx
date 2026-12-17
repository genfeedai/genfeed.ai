import { AgentCreativeDecisionInbox } from '@genfeedai/agent/components/AgentCreativeDecisionInbox';
import type { IDesktopCreativeDecisionItem } from '@genfeedai/contracts/desktop';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const sampleDecisions: IDesktopCreativeDecisionItem[] = [
  {
    answeredAt: null,
    createdAt: '2026-12-08T10:00:00.000Z',
    decisionId: 'dec-1',
    description: 'Select the winning YouTube thumbnail.',
    kind: 'variation_pick',
    options: [
      {
        id: 'opt-1',
        label: 'Variation 1 — Bold',
        previewUrl: 'https://cdn.test/thumb-1.png',
      },
      {
        id: 'opt-2',
        label: 'Variation 2 — Clean',
        previewUrl: 'https://cdn.test/thumb-2.png',
      },
      {
        id: 'opt-redo',
        label: 'Regenerate',
        requireReason: true,
      },
    ],
    reason: null,
    selectedOptionId: null,
    status: 'pending',
    threadId: 'thread-1',
    title: 'Pick YouTube Thumbnail Winner',
    turnId: 'turn-1',
  },
  {
    answeredAt: null,
    createdAt: '2026-12-08T10:02:00.000Z',
    decisionId: 'dec-2',
    kind: 'storyboard_approval',
    options: [
      { id: 'approve', label: 'Approve frames & generate video' },
      { id: 'hold', label: 'Revise frames' },
    ],
    reason: null,
    selectedOptionId: null,
    status: 'pending',
    threadId: 'thread-2',
    title: 'Approve Storyboard Frames',
    turnId: 'turn-2',
  },
];

describe('AgentCreativeDecisionInbox', () => {
  it('supports keyboard 1-9 selection, Enter submission, and j/k queue navigation', async () => {
    const onAnswer = vi.fn().mockResolvedValue(undefined);
    const onWithdraw = vi.fn().mockResolvedValue(undefined);

    render(
      <AgentCreativeDecisionInbox
        decisions={sampleDecisions}
        onAnswer={onAnswer}
        onWithdraw={onWithdraw}
      />,
    );

    const inbox = screen.getByTestId('agent-creative-decision-inbox');
    expect(
      screen.getByText('Pick YouTube Thumbnail Winner'),
    ).toBeInTheDocument();

    // Press "2" then "Enter" to confirm option 2.
    fireEvent.keyDown(inbox, { key: '2' });
    fireEvent.keyDown(inbox, { key: 'Enter' });

    await waitFor(() =>
      expect(onAnswer).toHaveBeenCalledWith({
        decisionId: 'dec-1',
        optionId: 'opt-2',
      }),
    );

    // Navigate to next pending decision with "j".
    fireEvent.keyDown(inbox, { key: 'j' });
    expect(screen.getByText('Approve Storyboard Frames')).toBeInTheDocument();

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Dismiss' })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(onWithdraw).toHaveBeenCalledWith('dec-2'));
  });

  it('keeps the reviewed decision when a newer one arrives', () => {
    const onAnswer = vi.fn();
    const { rerender } = render(
      <AgentCreativeDecisionInbox
        decisions={[sampleDecisions[0]]}
        onAnswer={onAnswer}
      />,
    );
    const inbox = screen.getByTestId('agent-creative-decision-inbox');
    fireEvent.keyDown(inbox, { key: '2' });
    rerender(
      <AgentCreativeDecisionInbox
        decisions={[...sampleDecisions].reverse()}
        onAnswer={onAnswer}
      />,
    );
    expect(screen.getByText(sampleDecisions[0].title)).toBeInTheDocument();
    const selected = screen.getByRole('radio', { checked: true });
    expect(selected).toHaveTextContent('Variation 2');
    fireEvent.keyDown(selected, { key: 'Enter' });
    expect(onAnswer).toHaveBeenCalledWith({
      decisionId: 'dec-1',
      optionId: 'opt-2',
    });
  });

  it('leaves Enter on Dismiss to native button activation', () => {
    const onAnswer = vi.fn();
    render(
      <AgentCreativeDecisionInbox
        decisions={sampleDecisions}
        onAnswer={onAnswer}
      />,
    );
    expect(
      fireEvent.keyDown(screen.getByRole('button', { name: 'Dismiss' }), {
        key: 'Enter',
      }),
    ).toBe(true);
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('selects beyond nine with arrow keys and advertises only valid digits', async () => {
    const onAnswer = vi.fn();
    const options = Array.from({ length: 11 }, (_, i) => ({
      id: String(i + 1),
      label: `Choice ${i + 1}`,
    }));
    render(
      <AgentCreativeDecisionInbox
        decisions={[{ ...sampleDecisions[0], options }]}
        onAnswer={onAnswer}
      />,
    );
    const inbox = screen.getByTestId('agent-creative-decision-inbox');
    expect(inbox).toHaveTextContent('1-9');
    const radios = screen.getAllByRole('radio');
    radios[0].focus();
    fireEvent.keyDown(radios[0], { key: '9' });
    expect(radios[8]).toHaveFocus();
    for (const index of [9, 10]) {
      fireEvent.keyDown(radios[index - 1], { key: 'ArrowDown' });
      await waitFor(() => expect(radios[index]).toHaveFocus());
      expect(radios[index]).toBeChecked();
    }
    fireEvent.keyDown(radios[10], { key: 'Enter' });
    expect(onAnswer).toHaveBeenCalledWith({
      decisionId: 'dec-1',
      optionId: '11',
    });
  });

  it('requires a reason before submitting an option marked requireReason', async () => {
    const onAnswer = vi.fn().mockResolvedValue(undefined);

    render(
      <AgentCreativeDecisionInbox
        decisions={[sampleDecisions[0]]}
        onAnswer={onAnswer}
      />,
    );

    const inbox = screen.getByTestId('agent-creative-decision-inbox');
    fireEvent.keyDown(inbox, { key: '3' });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(onAnswer).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Add a short reason for this choice.',
    );

    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: 'Make the headline larger' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() =>
      expect(onAnswer).toHaveBeenCalledWith({
        decisionId: 'dec-1',
        optionId: 'opt-redo',
        reason: 'Make the headline larger',
      }),
    );
  });
});
