import '@testing-library/jest-dom/vitest';
import type { Task } from '@services/management/tasks.service';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const mocks = vi.hoisted(() => ({
  model: { isLoading: false, task: null as unknown },
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));

vi.mock('@/features/tasks/hooks/use-task-detail', () => ({
  useTaskDetail: () => mocks.model,
}));

vi.mock('./task-detail-view', () => ({
  default: ({ layout }: { layout: string }) => (
    <div data-testid="task-detail-view">{layout}</div>
  ),
}));

import TaskDetailModal from './task-detail-modal';

const TASK = {
  id: 'task-1',
  identifier: 'GEN-5',
  title: 'Plan launch',
} as Task;

function renderModal(
  overrides: Partial<Parameters<typeof TaskDetailModal>[0]> = {},
) {
  const props = {
    neighbourIds: { next: 'task-2', previous: null },
    onClose: vi.fn(),
    onOpenTask: vi.fn(),
    taskId: 'task-1',
    ...overrides,
  };
  render(<TaskDetailModal {...props} />);
  return props;
}

describe('TaskDetailModal', () => {
  beforeEach(() => {
    mocks.model = { isLoading: false, task: TASK };
  });

  it('shows the task in the shared dialog, titled by its identifier', () => {
    renderModal();

    expect(screen.getByRole('dialog')).toBeVisible();
    const title = screen.getByRole('heading', { name: 'GEN-5' });
    expect(title).toBeVisible();
    // The shared DialogTitle owns the type; the call site only places it.
    expect(title).not.toHaveClass('font-mono', 'text-muted-foreground');
    expect(screen.getByTestId('task-detail-view')).toHaveTextContent('modal');
  });

  it('offers Open as page on the task’s own route', () => {
    renderModal();

    expect(screen.getByRole('link', { name: 'Open as page' })).toHaveAttribute(
      'href',
      '/acme/moonrise/workspace/tasks/GEN-5',
    );
  });

  it('shows Open as page as an icon, like the other header controls', () => {
    renderModal();

    const link = screen.getByRole('link', { name: 'Open as page' });
    expect(link).toHaveTextContent('');
    expect(link).toHaveClass('h-8', 'w-8');
  });

  it('keeps only the title and Close in the header; navigation is in the toolbar', async () => {
    const user = userEvent.setup();
    const props = renderModal();

    const header = screen.getByRole('heading', {
      name: 'GEN-5',
    }).parentElement;
    const close = screen.getByRole('button', { name: 'Close' });
    const toolbar = screen.getByTestId('task-detail-modal-toolbar');
    expect(header).toContainElement(close);
    expect(close).not.toHaveClass('absolute');
    expect(header?.querySelectorAll('button, a')).toHaveLength(1);
    expect(toolbar).toContainElement(
      screen.getByRole('button', { name: 'Next task' }),
    );
    expect(toolbar).toContainElement(
      screen.getByRole('link', { name: 'Open as page' }),
    );
    await user.click(close);

    expect(props.onClose).toHaveBeenCalled();
  });

  it('moves to the neighbouring tasks and disables the missing one', async () => {
    const user = userEvent.setup();
    const props = renderModal();

    expect(
      screen.getByRole('button', { name: 'Previous task' }),
    ).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Next task' }));

    expect(props.onOpenTask).toHaveBeenCalledWith('task-2');
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    const props = renderModal();

    await user.keyboard('{Escape}');

    expect(props.onClose).toHaveBeenCalled();
  });

  it('says so when the task cannot be found', () => {
    mocks.model = { isLoading: false, task: null };
    renderModal();

    expect(screen.getByText('Task not found')).toBeVisible();
  });
});
