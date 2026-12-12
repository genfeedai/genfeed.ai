import type { TaskComment } from '@services/management/task-comments.service';
import type { CreateTaskInput, Task } from '@services/management/tasks.service';
import type { TaskCommentDraft } from '@/features/tasks/components/task-comment-composer';

/** The task, what hangs off it, and every change a person can make to it. */
export interface TaskDetailModel {
  addComment: (draft: TaskCommentDraft) => Promise<boolean>;
  addSubTask: (title: string) => Promise<boolean>;
  children: Task[];
  comments: TaskComment[];
  /** Approve, request changes or dismiss: the task's review transitions. */
  review: (action: 'approve' | 'dismiss' | 'request-changes') => Promise<void>;
  /** Keeps, unkeeps or trashes one generated output of the task. */
  changeOutput: (
    action: 'keep' | 'trash' | 'unkeep',
    outputId: string,
  ) => Promise<void>;
  isLoading: boolean;
  isReviewing: boolean;
  isSubmittingComment: boolean;
  task: Task | null;
  /** Opens the task's planning thread in the agent app. */
  planNextSteps: () => Promise<void>;
  /** Updates the task or one of its sub-tasks; resolves false when it failed. */
  updateTask: (
    taskId: string,
    input: Partial<CreateTaskInput>,
  ) => Promise<boolean>;
}

export interface TaskDetailViewProps {
  /** Where the content sits: in the modal, or on the task's own page. */
  layout: 'modal' | 'page';
  model: TaskDetailModel;
}

export interface UseTaskDetailParams {
  /** The task's id, or its identifier (such as GEN-42) when `useIdentifier`. */
  issueId: string;
  useIdentifier?: boolean;
}

export interface TaskDetailModalProps {
  /** The task before and after this one in the list, for the up and down arrows. */
  neighbourIds: { next: string | null; previous: string | null };
  onClose: () => void;
  onOpenTask: (taskId: string) => void;
  taskId: string;
}
