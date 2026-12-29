import '@testing-library/jest-dom/vitest';
import type { Task } from '@services/management/tasks.service';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TaskDetailPage from './task-detail-page';

const state = vi.hoisted(() => ({ task: null as Task | null }));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));
vi.mock('@/features/tasks/hooks/use-task-detail', () => ({
  useTaskDetail: () => ({ isLoading: false, task: state.task }),
}));
vi.mock('@/features/tasks/components/task-detail/task-detail-view', () => ({
  default: () => <div>Task content</div>,
}));

describe('TaskDetailPage', () => {
  beforeEach(() => {
    state.task = null;
  });

  it('leaves the way back to the shell breadcrumb', () => {
    state.task = { id: 'task-1', title: 'Plan launch' } as unknown as Task;
    render(<TaskDetailPage issueId="task-1" />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Plan launch' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Task content')).toBeVisible();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('says when the task does not exist', () => {
    render(<TaskDetailPage issueId="missing" />);

    expect(screen.getByText('Task not found')).toBeVisible();
  });
});
