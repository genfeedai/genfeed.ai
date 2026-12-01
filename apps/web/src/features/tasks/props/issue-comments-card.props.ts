import type { TaskComment } from '@services/management/task-comments.service';
import type { RefObject } from 'react';
import type { TaskCommentDraft } from '@/features/tasks/components/task-comment-composer';

export type IssueCommentsCardProps = {
  comments: TaskComment[];
  visibleComments: TaskComment[];
  hiddenCommentCount: number;
  showAllComments: boolean;
  isSubmitting: boolean;
  lastCommentRef: RefObject<HTMLDivElement | null>;
  visibleCommentCount: number;
  onShowAllComments: () => void;
  onScrollToLatest: () => void;
  onAddComment: (draft: TaskCommentDraft) => Promise<boolean>;
};
