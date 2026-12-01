import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import TaskCommentComposer from './task-comment-composer';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

vi.mock('@/components/workspace-shell/use-agent-thread-members', () => ({
  useAgentThreadMembers: () => ({
    isFailed: false,
    isLoading: false,
    members: [
      {
        avatarUrl: null,
        brandIds: [],
        name: 'Marco Rossi',
        roleKey: 'editor',
        roleLabel: 'Editor',
        userId: 'user-marco',
      },
    ],
    membersById: new Map(),
    retry: () => undefined,
  }),
}));

// The TipTap editor needs a real DOM layout; a textarea keeps these tests on
// the composer's own behaviour. Typing "@Marco" stands in for picking the chip.
vi.mock('@ui/prompt-editor/PromptEditor', () => ({
  default: ({
    ariaLabel,
    onDocumentChange,
    onSubmit,
    onValueChange,
    placeholder,
  }: {
    ariaLabel?: string;
    onDocumentChange?: (document: unknown) => void;
    onSubmit?: () => void;
    onValueChange?: (value: string) => void;
    placeholder?: string;
  }) => (
    <textarea
      aria-label={ariaLabel}
      placeholder={placeholder}
      onChange={(event) => {
        const value = event.target.value;
        onValueChange?.(value);
        onDocumentChange?.({
          content: value.includes('@Marco')
            ? [{ attrs: { userId: 'user-marco' }, type: 'teamMention' }]
            : [],
          type: 'doc',
        });
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          onSubmit?.();
        }
      }}
    />
  ),
}));

describe('TaskCommentComposer', () => {
  it('keeps the Comment button off until something is written', async () => {
    render(<TaskCommentComposer isSubmitting={false} onSubmit={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Comment' })).toBeDisabled();

    await userEvent.type(
      screen.getByRole('textbox', { name: 'Write a comment' }),
      'Looks good',
    );

    expect(screen.getByRole('button', { name: 'Comment' })).toBeEnabled();
  });

  it('posts the text with the ids of the teammates it tags, then clears', async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    render(<TaskCommentComposer isSubmitting={false} onSubmit={onSubmit} />);

    await userEvent.type(
      screen.getByRole('textbox', { name: 'Write a comment' }),
      '@Marco check the cut',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Comment' }));

    expect(onSubmit).toHaveBeenCalledWith({
      body: '@Marco check the cut',
      mentionedUserIds: ['user-marco'],
    });
    await waitFor(() =>
      expect(
        screen.getByRole('textbox', { name: 'Write a comment' }),
      ).toHaveValue(''),
    );
  });

  it('posts on Enter', async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    render(<TaskCommentComposer isSubmitting={false} onSubmit={onSubmit} />);

    await userEvent.type(
      screen.getByRole('textbox', { name: 'Write a comment' }),
      'Shipped{Enter}',
    );

    expect(onSubmit).toHaveBeenCalledWith({
      body: 'Shipped',
      mentionedUserIds: [],
    });
  });

  it('keeps the draft when the comment could not be saved', async () => {
    const onSubmit = vi.fn().mockResolvedValue(false);
    render(<TaskCommentComposer isSubmitting={false} onSubmit={onSubmit} />);

    await userEvent.type(
      screen.getByRole('textbox', { name: 'Write a comment' }),
      'Try again',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Comment' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(
      screen.getByRole('textbox', { name: 'Write a comment' }),
    ).toHaveValue('Try again');
  });
});
