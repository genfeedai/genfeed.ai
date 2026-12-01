import { BaseService } from '@services/core/base.service';

export interface CreateTaskCommentInput {
  body: string;
  /** Canonical user ids of the teammates the comment mentions. */
  mentionedUserIds?: string[];
}

/** A teammate a comment mentions, with the name the server resolved. */
export interface TaskCommentMention {
  id: string;
  name: string;
}

export class TaskComment {
  id!: string;
  organizationId!: string;
  taskId!: string;
  authorUserId?: string;
  authorAgentId?: string;
  body!: string;
  mentionedUserIds?: string[];
  mentions?: TaskCommentMention[];
  isDeleted!: boolean;
  createdAt!: string;
  updatedAt!: string;

  constructor(partial: Partial<TaskComment>) {
    Object.assign(this, partial);
  }

  get isAgentComment(): boolean {
    return !!this.authorAgentId && !this.authorUserId;
  }
}

export class TaskCommentsService extends BaseService<
  TaskComment,
  CreateTaskCommentInput,
  Partial<CreateTaskCommentInput>
> {
  constructor(token: string, taskId: string) {
    super(`/tasks/${taskId}/comments`, token, TaskComment);
  }

  public static getInstanceForTask(
    token: string,
    taskId: string,
  ): TaskCommentsService {
    return BaseService.getDataServiceInstance(
      TaskCommentsService,
      token,
      taskId,
    ) as TaskCommentsService;
  }

  async list(signal?: AbortSignal): Promise<TaskComment[]> {
    return this.findAll({}, signal);
  }

  async addComment(
    body: string,
    mentionedUserIds: readonly string[] = [],
  ): Promise<TaskComment> {
    return this.post({
      body,
      ...(mentionedUserIds.length > 0
        ? { mentionedUserIds: [...mentionedUserIds] }
        : {}),
    });
  }

  async deleteComment(commentId: string): Promise<void> {
    await this.executeWithErrorHandling(
      `DELETE ${this.baseURL}/${commentId}`,
      this.instance.delete(`/${commentId}`).then(() => undefined),
    );
  }
}
