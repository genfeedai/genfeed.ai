import { AgentInputRequestOverlay } from '@genfeedai/agent/components/AgentInputRequestOverlay';
import type { AgentInputRequest } from '@genfeedai/agent/models/agent-chat.model';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../apps/web/tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

function makeRequest(
  overrides: Partial<AgentInputRequest> = {},
): AgentInputRequest {
  return {
    allowFreeText: true,
    inputRequestId: 'input-request-1',
    options: [
      {
        description:
          'Keep the explicit upload control and allow drag and drop.',
        id: 'hybrid',
        label: 'Hybrid',
      },
      {
        description: 'Use drag and drop only.',
        id: 'dropzone',
        label: 'Dropzone only',
      },
    ],
    prompt: 'Which interaction model should the prompt bar optimize for?',
    recommendedOptionId: 'hybrid',
    runId: 'run-1',
    threadId: 'thread-1',
    title: 'Interaction',
    ...overrides,
  };
}

describe('AgentInputRequestOverlay', () => {
  it('keeps decorative option numbers out of single-choice accessible names', () => {
    const onSubmit = vi.fn();
    render(
      <AgentInputRequestOverlay
        onSubmit={onSubmit}
        request={makeRequest({
          allowFreeText: false,
          options: [{ id: 'skip', label: 'Skip' }],
        })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Skip$/ }));
    expect(onSubmit).toHaveBeenCalledWith('Skip', ['skip']);
  });

  it('submits Skip alone even when multi-select is at its limit', async () => {
    const onSubmit = vi.fn();
    render(
      <AgentInputRequestOverlay
        onSubmit={onSubmit}
        request={makeRequest({
          allowFreeText: false,
          isMultiSelect: true,
          maxSelections: 1,
          metadata: { submitImmediatelyOptionIds: ['skip'] },
          options: [
            { id: 'grow', label: 'Grow audience' },
            { id: 'skip', label: 'Skip' },
          ],
        })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Grow audience' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith('Skip', ['skip']),
    );
  });

  it('keeps pick-one cards in the conversation column for the inline variant', () => {
    const { container } = render(
      <AgentInputRequestOverlay
        onSubmit={vi.fn()}
        request={makeRequest()}
        variant="inline"
      />,
    );

    expect(container.firstChild).not.toHaveClass('absolute');
    expect(screen.getByText('Choose one')).toBeInTheDocument();
  });

  it('shows option text as the agent wrote it', () => {
    render(
      <AgentInputRequestOverlay onSubmit={vi.fn()} request={makeRequest()} />,
    );

    expect(screen.getByRole('button', { name: /Hybrid/ })).not.toHaveClass(
      'capitalize',
    );
  });

  it('submits the selected option immediately', () => {
    const onSubmit = vi.fn();

    render(
      <AgentInputRequestOverlay onSubmit={onSubmit} request={makeRequest()} />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Hybrid/ }));

    expect(screen.getByText('Recommended')).toBeInTheDocument();
    expect(screen.queryByText('Hybrid (Recommended)')).not.toBeInTheDocument();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('Hybrid', ['hybrid']);
  });

  it('submits the free-text answer when provided', () => {
    const onSubmit = vi.fn();

    render(
      <AgentInputRequestOverlay onSubmit={onSubmit} request={makeRequest()} />,
    );

    fireEvent.change(screen.getByPlaceholderText(/type your own answer/i), {
      target: { value: 'Use a wider drop zone on desktop only.' },
    });
    fireEvent.click(screen.getByText('Use this answer'));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith(
      'Use a wider drop zone on desktop only.',
    );
  });

  it('marks the chosen option selected and keeps Other visible', () => {
    const onSubmit = vi.fn();

    render(
      <AgentInputRequestOverlay onSubmit={onSubmit} request={makeRequest()} />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Hybrid/ }));

    expect(screen.getByRole('button', { name: /Hybrid/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByLabelText('Other')).toBeInTheDocument();
  });
});

describe('ask transitions', () => {
  it('resets the answer and selection when a new ask arrives without remounting', () => {
    const onSubmit = vi.fn();
    const { rerender } = render(
      <AgentInputRequestOverlay request={makeRequest()} onSubmit={onSubmit} />,
    );
    fireEvent.change(screen.getByLabelText('Other'), {
      target: { value: 'Old answer' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Hybrid/ }));
    expect(screen.queryByText('Dropzone only')).not.toBeInTheDocument();
    rerender(
      <AgentInputRequestOverlay
        request={makeRequest({ inputRequestId: 'new-ask' })}
        onSubmit={onSubmit}
      />,
    );
    expect(screen.getByLabelText('Other')).toHaveValue('');
    expect(screen.getByText('Dropzone only')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Hybrid/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('restores choices after a failed submit and retries without a stuck selection', async () => {
    const onSubmit = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);
    render(
      <AgentInputRequestOverlay request={makeRequest()} onSubmit={onSubmit} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Hybrid/ }));
    await screen.findByRole('alert');
    expect(screen.getByText('Dropzone only')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Dropzone only'));
    await waitFor(() =>
      expect(onSubmit).toHaveBeenLastCalledWith('Dropzone only', ['dropzone']),
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('ignores duplicate clicks while an answer is being persisted', () => {
    const onSubmit = vi.fn(() => new Promise<void>(() => undefined));
    render(
      <AgentInputRequestOverlay request={makeRequest()} onSubmit={onSubmit} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Hybrid/ }));
    fireEvent.click(screen.getByRole('button', { name: /Hybrid/ }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

it('ignores a rejected answer belonging to the previous ask', async () => {
  let rejectOld: ((reason: Error) => void) | undefined;
  const onSubmit = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectOld = reject;
        }),
    )
    .mockImplementation(() => new Promise<void>(() => undefined));
  const { rerender } = render(
    <AgentInputRequestOverlay request={makeRequest()} onSubmit={onSubmit} />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Hybrid/ }));
  rerender(
    <AgentInputRequestOverlay
      request={makeRequest({ inputRequestId: 'new-ask' })}
      onSubmit={onSubmit}
    />,
  );
  fireEvent.click(screen.getByText('Dropzone only'));
  await act(async () => rejectOld?.(new Error('Late rejection')));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Dropzone only/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  fireEvent.click(screen.getByText('Dropzone only'));
  expect(onSubmit).toHaveBeenCalledTimes(2);
});

describe('button-only and multi-select input', () => {
  it('hides the free-text field on a button-only card', () => {
    render(
      <AgentInputRequestOverlay
        onSubmit={vi.fn()}
        request={makeRequest({ allowFreeText: false })}
      />,
    );
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByText('Other')).not.toBeInTheDocument();
    expect(screen.queryByText('Submit answers')).not.toBeInTheDocument();
  });

  it('toggles options then submits joined labels and their ids on confirmation', () => {
    const onSubmit = vi.fn();
    render(
      <AgentInputRequestOverlay
        onSubmit={onSubmit}
        request={makeRequest({ allowFreeText: false, isMultiSelect: true })}
      />,
    );
    expect(screen.getByText('Submit answers').closest('button')).toBeDisabled();
    fireEvent.click(screen.getByText('Hybrid'));
    fireEvent.click(screen.getByText('Dropzone only'));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Submit answers'));
    expect(onSubmit).toHaveBeenCalledWith('Hybrid, Dropzone only', [
      'hybrid',
      'dropzone',
    ]);
  });

  it('enforces the selection limit and permits deselecting a chip', () => {
    const onSubmit = vi.fn();
    render(
      <AgentInputRequestOverlay
        onSubmit={onSubmit}
        request={makeRequest({
          allowFreeText: false,
          isMultiSelect: true,
          maxSelections: 1,
        })}
      />,
    );
    fireEvent.click(screen.getByText('Hybrid'));
    expect(
      screen.getByRole('button', { name: /Dropzone only/ }),
    ).toBeDisabled();
    fireEvent.click(screen.getByText('Hybrid'));
    fireEvent.click(screen.getByText('Dropzone only'));
    fireEvent.click(screen.getByText('Submit answers'));
    expect(onSubmit).toHaveBeenCalledWith('Dropzone only', ['dropzone']);
  });
});

it.each([false, true])(
  'only immediately submits multi-select Skip when the request opts in: %s',
  (optIn) => {
    const onSubmit = vi.fn();
    render(
      <AgentInputRequestOverlay
        onSubmit={onSubmit}
        request={makeRequest({
          allowFreeText: false,
          isMultiSelect: true,
          maxSelections: 1,
          metadata: optIn ? { submitImmediatelyOptionIds: ['skip'] } : {},
          options: [
            { id: 'hybrid', label: 'Hybrid' },
            { id: 'skip', label: 'Skip' },
          ],
        })}
      />,
    );
    fireEvent.click(screen.getByText('Skip'));
    if (optIn) expect(onSubmit).toHaveBeenCalledWith('Skip', ['skip']);
    else {
      expect(onSubmit).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('Submit answers'));
      expect(onSubmit).toHaveBeenCalledWith('Skip', ['skip']);
    }
  },
);

describe('AgentInputRequestOverlay docked above the prompt bar', () => {
  it('has no field of its own: the prompt bar takes the typed answer', () => {
    const onSubmit = vi.fn();
    render(
      <AgentInputRequestOverlay
        onSubmit={onSubmit}
        request={makeRequest({ allowFreeText: true })}
        variant="composer"
      />,
    );
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByText('Other')).not.toBeInTheDocument();
    expect(screen.queryByText('Submit answers')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Hybrid'));
    expect(onSubmit).toHaveBeenCalledWith('Hybrid', ['hybrid']);
  });

  it('keeps the confirm button for a multiple choice', () => {
    const onSubmit = vi.fn();
    render(
      <AgentInputRequestOverlay
        onSubmit={onSubmit}
        request={makeRequest({ allowFreeText: true, isMultiSelect: true })}
        variant="composer"
      />,
    );
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Hybrid'));
    fireEvent.click(screen.getByText('Dropzone only'));
    fireEvent.click(screen.getByText('Submit answers'));
    expect(onSubmit).toHaveBeenCalledWith('Hybrid, Dropzone only', [
      'hybrid',
      'dropzone',
    ]);
  });

  it('keeps the inline field outside the prompt bar', () => {
    render(
      <AgentInputRequestOverlay
        onSubmit={vi.fn()}
        request={makeRequest({ allowFreeText: true })}
      />,
    );
    expect(screen.getByRole('textbox')).toBeInTheDocument();
  });

  it('collapses into a one-line preview and expands back', () => {
    render(
      <AgentInputRequestOverlay
        onSubmit={vi.fn()}
        request={makeRequest()}
        variant="composer"
      />,
    );

    expect(screen.getByText('Hybrid')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('agent-input-request-toggle'));
    expect(screen.queryByText('Hybrid')).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Which interaction model should the prompt bar optimize for?',
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('agent-input-request-toggle'));
    expect(screen.getByText('Hybrid')).toBeInTheDocument();
  });

  it('selects an option via 1-9 keyboard shortcuts when docked and ignores them while collapsed', () => {
    const onSubmit = vi.fn();
    render(
      <AgentInputRequestOverlay
        onSubmit={onSubmit}
        request={makeRequest()}
        variant="composer"
      />,
    );

    fireEvent.click(screen.getByTestId('agent-input-request-toggle'));
    fireEvent.keyDown(document.body, { key: '1' });
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('agent-input-request-toggle'));
    fireEvent.keyDown(document.body, { key: '2' });
    expect(onSubmit).toHaveBeenCalledWith('Dropzone only', ['dropzone']);
  });

  it('hides the internal submit button when the composer footer owns submission', () => {
    render(
      <AgentInputRequestOverlay
        hasExternalSubmit
        onSubmit={vi.fn()}
        request={makeRequest({ isMultiSelect: true })}
        variant="composer"
      />,
    );

    expect(screen.queryByText('Submit answers')).not.toBeInTheDocument();
  });

  it('steps through multi-question prompts with counter, immediate advance, and combined submission', () => {
    const onSubmit = vi.fn();
    render(
      <AgentInputRequestOverlay
        onSubmit={onSubmit}
        request={makeRequest({
          questions: [
            {
              header: 'Question 1',
              id: 'q1',
              options: [
                { id: 'workflow', label: 'Creator workflow' },
                { id: 'stack', label: 'Stack consolidation' },
              ],
              prompt: 'Which launch angle should lead?',
            },
            {
              header: 'Question 2',
              id: 'q2',
              isMultiSelect: true,
              options: [
                { id: 'x', label: 'X' },
                { id: 'li', label: 'LinkedIn' },
              ],
              prompt: 'Which channels should receive drafts?',
            },
          ],
        })}
        variant="composer"
      />,
    );

    expect(screen.getByTestId('agent-input-request-counter')).toHaveTextContent(
      '1/2',
    );
    fireEvent.click(screen.getByRole('button', { name: /Creator workflow/ }));
    expect(onSubmit).not.toHaveBeenCalled();

    expect(screen.getByTestId('agent-input-request-counter')).toHaveTextContent(
      '2/2',
    );
    fireEvent.click(screen.getByRole('button', { name: /^X$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^LinkedIn$/ }));
    fireEvent.click(screen.getByText('Submit answers'));

    expect(onSubmit).toHaveBeenCalledWith(
      'Question 1: Creator workflow\nQuestion 2: X, LinkedIn',
      ['workflow', 'x', 'li'],
    );
  });

  it('answers two sequential single-select questions on two immediate digit key presses', () => {
    const onSubmit = vi.fn();
    render(
      <AgentInputRequestOverlay
        onSubmit={onSubmit}
        request={makeRequest({
          questions: [
            {
              header: 'Question 1',
              id: 'q1',
              options: [
                { id: 'workflow', label: 'Creator workflow' },
                { id: 'stack', label: 'Stack consolidation' },
              ],
              prompt: 'Which launch angle should lead?',
            },
            {
              header: 'Question 2',
              id: 'q2',
              options: [
                { id: 'x', label: 'X' },
                { id: 'li', label: 'LinkedIn' },
              ],
              prompt: 'Which primary channel should receive drafts?',
            },
          ],
        })}
        variant="composer"
      />,
    );

    expect(screen.getByTestId('agent-input-request-counter')).toHaveTextContent(
      '1/2',
    );

    fireEvent.keyDown(document.body, { key: '1' });
    fireEvent.keyDown(document.body, { key: '2' });

    expect(screen.getByTestId('agent-input-request-counter')).toHaveTextContent(
      '2/2',
    );

    fireEvent.click(screen.getByText('Submit answers'));

    expect(onSubmit).toHaveBeenCalledWith(
      'Question 1: Creator workflow\nQuestion 2: LinkedIn',
      ['workflow', 'li'],
    );
  });

  it('calls onDismiss when a dismissible prompt is closed', () => {
    const onDismiss = vi.fn();
    render(
      <AgentInputRequestOverlay
        onDismiss={onDismiss}
        onSubmit={vi.fn()}
        request={makeRequest({ dismissible: true })}
        variant="composer"
      />,
    );

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Dismiss question without answering',
      }),
    );
    expect(onDismiss).toHaveBeenCalledWith('input-request-1');
  });

  it('says a refused answer was not saved until the next try, on its question only', () => {
    const message = 'Your answer was not saved. Try again.';
    const { setRefusedInputRequestId } = useAgentChatStore.getState();
    act(() => setRefusedInputRequestId('input-request-1'));
    const { rerender } = render(
      <AgentInputRequestOverlay onSubmit={vi.fn()} request={makeRequest()} />,
    );
    expect(screen.getByText(message)).toBeVisible();

    rerender(
      <AgentInputRequestOverlay
        onSubmit={vi.fn()}
        request={makeRequest({ inputRequestId: 'input-request-2' })}
      />,
    );
    expect(screen.queryByText(message)).toBeNull();

    rerender(
      <AgentInputRequestOverlay onSubmit={vi.fn()} request={makeRequest()} />,
    );
    act(() => setRefusedInputRequestId(null));
    expect(screen.queryByText(message)).toBeNull();
  });
});
