import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithMessages } from '../controls/testMessages';
import { useExecutionStore } from '../stores/execution';
import { WorkflowValidationAlert } from './WorkflowValidationAlert';

function failValidation(messages: string[]) {
  useExecutionStore.setState({
    validationErrors: {
      errors: messages.map((message, index) => ({
        message,
        nodeId: `node-${index}`,
        severity: 'error' as const,
      })),
      isValid: false,
      warnings: [],
    },
  });
}

describe('WorkflowValidationAlert', () => {
  it('names each problem once and clears them when dismissed', () => {
    failValidation(['Missing input', 'Missing input', 'Cycle detected']);
    renderWithMessages(<WorkflowValidationAlert />);

    expect(screen.getByRole('alert')).toHaveTextContent('Cannot run workflow');
    expect(screen.getAllByText('Missing input')).toHaveLength(1);
    expect(screen.getByText('Cycle detected')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss problems' }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(useExecutionStore.getState().validationErrors).toBeNull();
  });

  it('lists five problems and counts the rest', () => {
    failValidation(['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven']);
    renderWithMessages(<WorkflowValidationAlert />);

    expect(screen.getByText('Five')).toBeInTheDocument();
    expect(screen.queryByText('Six')).not.toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
  });
});
