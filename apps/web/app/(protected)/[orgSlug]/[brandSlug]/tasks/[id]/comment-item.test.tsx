import '@testing-library/jest-dom/vitest';
import { TaskComment } from '@services/management/task-comments.service';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CommentItem } from './comment-item';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

describe('CommentItem', () => {
  it('shows the author and marks a mentioned teammate as a chip', () => {
    render(
      <CommentItem
        authorName="Sofia Lang"
        comment={
          new TaskComment({
            authorUserId: 'user-sofia',
            body: '@Marco Rossi can you check the first two seconds?',
            createdAt: '2026-11-30T16:40:00.000Z',
            id: 'comment-1',
            mentions: [{ id: 'user-marco', name: 'Marco Rossi' }],
          })
        }
      />,
    );

    expect(screen.getByText('Sofia Lang')).toBeInTheDocument();
    expect(screen.getByText('@Marco Rossi')).toHaveClass('font-medium');
    expect(
      screen.getByText(/can you check the first two seconds/),
    ).toBeInTheDocument();
  });

  it('labels a comment written by an agent', () => {
    render(
      <CommentItem
        comment={
          new TaskComment({
            authorAgentId: 'agent-1',
            body: 'Re-rendered the tease.',
            createdAt: '2026-11-30T16:40:00.000Z',
            id: 'comment-2',
          })
        }
      />,
    );

    expect(screen.getAllByText(/agent/i).length).toBeGreaterThan(0);
    expect(screen.getByText('Re-rendered the tease.')).toBeInTheDocument();
  });
});
