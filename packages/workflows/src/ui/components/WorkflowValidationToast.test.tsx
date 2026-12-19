import { Toaster } from '@genfeedai/ui/primitives/toaster';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderWithMessages } from '../controls/testMessages';
import { useExecutionStore } from '../stores/execution';
import { WorkflowValidationToast } from './WorkflowValidationToast';

const VALIDATION_ERRORS = {
  errors: [
    { message: 'Missing input', nodeId: 'a', severity: 'error' as const },
    { message: 'Missing input', nodeId: 'b', severity: 'error' as const },
    { message: 'Cycle detected', nodeId: 'c', severity: 'error' as const },
  ],
  isValid: false,
  warnings: [],
};

beforeEach(() => {
  useExecutionStore.setState({ validationErrors: VALIDATION_ERRORS });
});

describe('WorkflowValidationToast', () => {
  it('names each problem once and clears them when dismissed', async () => {
    renderWithMessages(
      <>
        <Toaster theme="light" />
        <WorkflowValidationToast />
      </>,
    );

    expect(await screen.findByText('Cannot run workflow')).toBeInTheDocument();
    expect(screen.getAllByText('Missing input')).toHaveLength(1);
    expect(screen.getByText('Cycle detected')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close toast' }));
    await waitFor(() => {
      expect(useExecutionStore.getState().validationErrors).toBeNull();
    });
  });

  it('keeps the problems when the editor unmounts', async () => {
    renderWithMessages(<Toaster theme="light" />);
    const { unmount } = renderWithMessages(<WorkflowValidationToast />);
    expect(await screen.findByText('Cannot run workflow')).toBeInTheDocument();

    act(() => unmount());

    await waitFor(() => {
      expect(screen.queryByText('Cannot run workflow')).not.toBeInTheDocument();
    });
    expect(useExecutionStore.getState().validationErrors).toEqual(
      VALIDATION_ERRORS,
    );
  });
});
