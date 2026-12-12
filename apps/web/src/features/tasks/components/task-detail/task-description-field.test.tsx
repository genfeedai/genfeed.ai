import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

import TaskDescriptionField from './task-description-field';

describe('TaskDescriptionField', () => {
  it('shows the saved description and the placeholder when there is none', () => {
    const { rerender } = render(
      <TaskDescriptionField
        description="Rewrite the caption"
        onSave={vi.fn()}
        taskId="task-1"
      />,
    );
    expect(screen.getByText('Rewrite the caption')).toBeVisible();

    rerender(
      <TaskDescriptionField description="" onSave={vi.fn()} taskId="task-2" />,
    );
    expect(screen.getByText('Description')).toBeVisible();
  });

  it('saves what was typed when the field is left', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(
      <TaskDescriptionField description="" onSave={onSave} taskId="task-1" />,
    );

    await user.click(screen.getByRole('button'));
    await user.type(screen.getByRole('textbox'), 'Plan the launch');
    await user.tab();

    expect(onSave).toHaveBeenCalledWith('Plan the launch');
  });

  it('does not save when nothing changed', async () => {
    const onSave = vi.fn();
    const user = userEvent.setup();
    render(
      <TaskDescriptionField
        description="Same text"
        onSave={onSave}
        taskId="task-1"
      />,
    );

    await user.click(screen.getByRole('button'));
    await user.tab();

    expect(onSave).not.toHaveBeenCalled();
  });

  it('keeps the typed text when the saved copy comes back changed', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <TaskDescriptionField
        description="First"
        onSave={vi.fn()}
        taskId="task-1"
      />,
    );

    await user.click(screen.getByRole('button'));
    await user.type(screen.getByRole('textbox'), ' and more typing');
    // A save response or a refetch brings the server's trimmed copy back.
    rerender(
      <TaskDescriptionField
        description="First and more"
        onSave={vi.fn()}
        taskId="task-1"
      />,
    );

    expect(screen.getByRole('textbox')).toHaveValue('First and more typing');
  });

  it('loads the saved copy again when another task opens', () => {
    const { rerender } = render(
      <TaskDescriptionField
        description="First task"
        onSave={vi.fn()}
        taskId="task-1"
      />,
    );
    rerender(
      <TaskDescriptionField
        description="Second task"
        onSave={vi.fn()}
        taskId="task-2"
      />,
    );

    expect(screen.getByText('Second task')).toBeVisible();
  });
});
