import '@testing-library/jest-dom/vitest';
import type { Task } from '@services/management/tasks.service';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

import TaskSubTasks from './task-sub-tasks';

function subTask(overrides: Partial<Task>): Task {
  return {
    id: 'child-1',
    priority: 'medium',
    status: 'todo',
    title: 'Draft the hook',
    ...overrides,
  } as Task;
}

const OPEN = subTask({ id: 'open', title: 'Draft the hook' });
const DONE = subTask({ id: 'done', status: 'done', title: 'Pick the cover' });

describe('TaskSubTasks', () => {
  it('lists open sub-tasks with the finished count, and hides finished ones', () => {
    render(
      <TaskSubTasks
        onAdd={vi.fn()}
        onToggle={vi.fn()}
        subTasks={[OPEN, DONE]}
      />,
    );

    expect(screen.getByText('Draft the hook')).toBeVisible();
    expect(screen.queryByText('Pick the cover')).not.toBeInTheDocument();
    expect(screen.getByText('1/2')).toBeVisible();
  });

  it('shows and hides finished sub-tasks on request', async () => {
    const user = userEvent.setup();
    render(
      <TaskSubTasks
        onAdd={vi.fn()}
        onToggle={vi.fn()}
        subTasks={[OPEN, DONE]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Show completed' }));
    expect(screen.getByText('Pick the cover')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Hide completed' }));
    expect(screen.queryByText('Pick the cover')).not.toBeInTheDocument();
  });

  it('toggles a sub-task from its circle', async () => {
    const onToggle = vi.fn();
    const user = userEvent.setup();
    render(
      <TaskSubTasks onAdd={vi.fn()} onToggle={onToggle} subTasks={[OPEN]} />,
    );

    await user.click(screen.getByRole('checkbox'));

    expect(onToggle).toHaveBeenCalledWith(OPEN);
  });

  it('adds a sub-task in place when Enter leaves the field', async () => {
    const onAdd = vi.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(<TaskSubTasks onAdd={onAdd} onToggle={vi.fn()} subTasks={[]} />);

    await user.click(screen.getByRole('button', { name: 'Add sub-task' }));
    await user.type(screen.getByRole('textbox'), 'Write the CTA{Enter}');

    expect(onAdd).toHaveBeenCalledWith('Write the CTA');
    expect(screen.getByRole('button', { name: 'Add sub-task' })).toBeVisible();
  });

  it('adds nothing when Escape cancels the field', async () => {
    const onAdd = vi.fn();
    const user = userEvent.setup();
    render(<TaskSubTasks onAdd={onAdd} onToggle={vi.fn()} subTasks={[]} />);

    await user.click(screen.getByRole('button', { name: 'Add sub-task' }));
    await user.type(screen.getByRole('textbox'), 'Never mind{Escape}');

    expect(onAdd).not.toHaveBeenCalled();
  });
});
