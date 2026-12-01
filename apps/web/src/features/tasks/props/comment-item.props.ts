import type { TaskComment } from '@services/management/task-comments.service';

export type CommentItemProps = {
  comment: TaskComment;
  /** The teammate's name when the comment has a user author. */
  authorName?: string;
  authorAvatarUrl?: string | null;
};
