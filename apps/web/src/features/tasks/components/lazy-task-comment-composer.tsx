'use client';

import dynamic from 'next/dynamic';
import type { ComponentProps } from 'react';
import type TaskCommentComposer from '@/features/tasks/components/task-comment-composer';

/**
 * The composer pulls in the rich-text editor and its mention list, which is
 * about 118 kB of first-load JavaScript on the task page. It mounts below the
 * comments, so it loads in its own chunk; the placeholder holds its height.
 */
const TaskCommentComposerChunk = dynamic(
  () => import('@/features/tasks/components/task-comment-composer'),
  {
    loading: () => (
      <div aria-hidden className="h-[7.5rem] border-t border-border" />
    ),
    ssr: false,
  },
);

export default function LazyTaskCommentComposer(
  props: ComponentProps<typeof TaskCommentComposer>,
) {
  return <TaskCommentComposerChunk {...props} />;
}
