import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import EmptyWorkflowState from './EmptyWorkflowState';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/moonrise-org/moonrise-studio${path}`,
  }),
}));

describe('EmptyWorkflowState', () => {
  it('renders translated empty-library labels and actions', () => {
    const onCreate = vi.fn();
    render(<EmptyWorkflowState onCreate={onCreate} />);

    expect(screen.getByText('No workflows yet')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Browse Templates' }),
    ).toHaveAttribute(
      'href',
      '/moonrise-org/moonrise-studio/automation/workflows/templates',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Create Workflow' }));

    expect(onCreate).toHaveBeenCalledTimes(1);
  });
});
