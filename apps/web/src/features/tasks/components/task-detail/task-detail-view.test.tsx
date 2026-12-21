import '@testing-library/jest-dom/vitest';
import type { Task } from '@services/management/tasks.service';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TaskDetailViewProps } from '@/features/tasks/props/task-detail.props';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useIsAppAvailable: () => true,
}));

vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/workspace/workspace-task-inspector-hooks',
  () => ({
    useWorkspaceTaskLinkedOutputs: () => ({
      error: null,
      isLoading: false,
      outputs: [],
    }),
  }),
);

vi.mock('@/components/workspace-shell/use-agent-thread-members', () => ({
  useAgentThreadMembers: () => ({
    isLoading: false,
    members: [],
    membersById: new Map(),
  }),
}));

vi.mock('@/features/tasks/components/lazy-task-comment-composer', () => ({
  default: () => null,
}));

vi.mock('./task-properties', () => ({
  default: () => <div>Task properties</div>,
}));

import TaskDetailView from './task-detail-view';

const model = {
  children: [],
  comments: [],
  isReviewing: false,
  isSubmittingComment: false,
  task: {
    id: 'task-1',
    identifier: 'GEN-5',
    priority: 'medium',
    status: 'todo',
    title: 'Plan launch',
  } as unknown as Task,
} as unknown as TaskDetailViewProps['model'];

describe('TaskDetailView', () => {
  it.each(['modal', 'page'] as const)(
    'shows the properties once, at every width, in the %s',
    (layout) => {
      render(<TaskDetailView layout={layout} model={model} />);

      const rail = screen.getByTestId('task-detail-rail');
      expect(within(rail).getByText('Task properties')).toBeVisible();
      expect(screen.getAllByText('Task properties')).toHaveLength(1);
      expect(rail).not.toHaveClass('hidden');
      // Below the task on phones, beside it from `md`.
      expect(screen.getByTestId('task-detail')).toHaveClass(
        'flex-col',
        'md:flex-row',
      );
    },
  );

  it('shows the title in the modal only, as the page header has it', () => {
    const { unmount } = render(<TaskDetailView layout="modal" model={model} />);
    expect(
      screen.getByRole('heading', { name: 'Plan launch' }),
    ).toBeInTheDocument();
    unmount();

    render(<TaskDetailView layout="page" model={model} />);
    expect(screen.queryByText('Plan launch')).not.toBeInTheDocument();
    expect(screen.getByText('GEN-5')).toBeVisible();
  });

  it('lets the modal body shrink to the dialog instead of past its edge', () => {
    render(<TaskDetailView layout="modal" model={model} />);

    expect(screen.getByTestId('task-detail')).toHaveClass('min-w-0');
  });
});
