import type {
  HeyGenAvatarRef,
  IBrandAgentConfig,
  IWorkspaceInboxRead,
  IWorkspaceInboxReadState,
  TaskPriority,
  TaskReviewState,
  TaskStatus,
} from '@genfeedai/contracts/interfaces';
import {
  BaseService,
  type JsonApiResponseDocument,
} from '@services/core/base.service';
import { isServiceOperationError } from '@services/core/operation-error';

export type TaskLinkedEntityModel =
  | 'Article'
  | 'Evaluation'
  | 'Ingredient'
  | 'Post';

export type TaskExecutionPath =
  | 'agent_orchestrator'
  | 'caption_generation'
  | 'image_generation'
  | 'video_generation';

export type TaskOutputType =
  | 'caption'
  | 'facecam'
  | 'image'
  | 'ingredient'
  | 'newsletter'
  | 'post'
  | 'video';

export interface TaskLinkedEntity {
  entityId: string;
  entityModel: TaskLinkedEntityModel;
}

export interface TaskPlanThreadResponse {
  created: boolean;
  seeded: boolean;
  threadId: string;
}

interface TaskQualityAssessmentDimension {
  label: string;
  notes?: string;
  score: number;
}

export interface TaskQualityAssessment {
  dimensions: TaskQualityAssessmentDimension[];
  gate: 'fail' | 'needs_revision' | 'pass';
  repairLoopUsed: boolean;
  rubricVersion: string;
  score: number;
  suggestedFixes: string[];
  summary?: string;
  winnerSummary?: string;
}

export interface TaskProgress {
  activeRunCount: number;
  message?: string;
  percent: number;
  stage?: string;
}

export interface TaskEvent {
  id: string;
  payload?: Record<string, unknown>;
  timestamp: string;
  type: string;
}

export interface CreateTaskInput {
  assigneeAgentId?: string;
  assigneeUserId?: string;
  brandId?: string;
  description?: string;
  goalId?: string;
  elevenlabsVoiceId?: string;
  heygenAvatarId?: string;
  avatarRef?: HeyGenAvatarRef;
  voiceRef?: NonNullable<IBrandAgentConfig['defaultVoiceRef']>;
  linkedEntities?: TaskLinkedEntity[];
  outputType?: TaskOutputType;
  parentId?: string;
  platforms?: string[];
  priority?: TaskPriority;
  projectId?: string;
  request?: string;
  status?: TaskStatus;
  title: string;
  voiceId?: string;
  voiceProvider?: string;
}

/** A change to a task. `assigneeUserId: null` takes the person off it. */
export type UpdateTaskInput = Partial<
  Omit<CreateTaskInput, 'assigneeUserId'>
> & {
  assigneeUserId?: string | null;
};

export interface ListTasksParams {
  assigneeAgentId?: string;
  assigneeUserId?: string;
  /** When set, scopes the list to one brand. Omit for org-wide (all brands). */
  brandId?: string;
  limit?: number;
  page?: number;
  parentId?: string;
  priority?: TaskPriority;
  reviewState?: TaskReviewState;
  search?: string;
  sort?: string;
  status?: TaskStatus;
  view?: 'all' | 'inbox' | 'in_progress';
}

export class Task {
  id!: string;
  organizationId!: string;
  brandId?: string | null;
  userId?: string | null;
  taskNumber!: number;
  identifier!: string;
  title!: string;
  description?: string;
  status!: TaskStatus;
  priority!: TaskPriority;
  parentId?: string;
  projectId?: string;
  goalId?: string;
  assigneeUserId?: string | null;
  assigneeAgentId?: string;
  checkoutRunId?: string;
  checkoutAgentId?: string;
  checkedOutAt?: string;
  linkedEntities!: TaskLinkedEntity[];
  elevenlabsVoiceId?: string;
  heygenAvatarId?: string;
  avatarRef?: HeyGenAvatarRef;
  voiceRef?: NonNullable<IBrandAgentConfig['defaultVoiceRef']>;

  // AI execution fields
  request?: string;
  outputType?: TaskOutputType;
  platforms?: string[];
  reviewState?: TaskReviewState;
  executionPathUsed?: TaskExecutionPath;
  chosenModel?: string;
  chosenProvider?: string;
  routingSummary?: string;
  skillsUsed?: string[];
  skillVariantIds?: string[];
  reviewTriggered?: boolean;
  linkedExecutionIds?: string[];
  linkedOutputIds?: string[];
  approvedOutputIds?: string[];
  linkedApprovalIds?: string[];
  linkedIssueId?: string;
  voiceId?: string;
  voiceProvider?: string;
  planningThreadId?: string;
  resultPreview?: string;
  qualityAssessment?: TaskQualityAssessment;
  progress?: TaskProgress;
  eventStream?: TaskEvent[];
  failureReason?: string;
  requestedChangesReason?: string;
  dismissedReason?: string;
  decomposition?: Record<string, unknown>;
  completedAt?: string;
  dismissedAt?: string;

  isDeleted!: boolean;
  createdAt!: string;
  updatedAt!: string;

  constructor(partial: Partial<Task>) {
    Object.assign(this, partial);
  }

  get isOpen(): boolean {
    return !['done', 'cancelled'].includes(this.status);
  }

  get isBlocked(): boolean {
    return this.status === 'blocked';
  }
}

export function isTaskInWorkspaceInboxQueue(
  task: Pick<Task, 'dismissedAt' | 'reviewState'>,
): boolean {
  return task.dismissedAt == null && task.reviewState !== 'dismissed';
}

export function isUnreadWorkspaceInboxTask(
  task: Pick<Task, 'reviewState' | 'status'>,
): boolean {
  return (
    task.reviewState === 'pending_approval' ||
    task.reviewState === 'changes_requested' ||
    task.status === 'backlog' ||
    task.status === 'in_progress' ||
    task.status === 'in_review' ||
    task.status === 'failed'
  );
}

export class TasksService extends BaseService<
  Task,
  CreateTaskInput,
  UpdateTaskInput
> {
  constructor(token: string) {
    super('/tasks', token, Task);
  }

  public static getInstance(token: string): TasksService {
    return BaseService.getDataServiceInstance(TasksService, token);
  }

  async list(params: ListTasksParams = {}): Promise<Task[]> {
    return this.findAll(params as Record<string, unknown>);
  }

  async getByIdentifier(identifier: string): Promise<Task | null> {
    try {
      return await this.executeWithErrorHandling<Task>(
        `GET ${this.baseURL}/by-identifier/${identifier}`,
        this.instance
          .get<JsonApiResponseDocument>(`/by-identifier/${identifier}`)
          .then((res) => res.data)
          .then(async (res) => await this.mapOne(res)),
      );
    } catch (error) {
      if (isServiceOperationError(error) && error.status === 404) return null;
      throw error;
    }
  }

  async getChildren(taskId: string): Promise<Task[]> {
    return this.executeWithErrorHandling(
      `GET ${this.baseURL}/${taskId}/children`,
      this.instance
        .get<JsonApiResponseDocument>(`/${taskId}/children`)
        .then((res) => res.data)
        .then(async (res) => await this.mapMany(res)),
    );
  }

  async createTask(input: CreateTaskInput): Promise<Task> {
    return this.post(input);
  }

  /** `patch` drops null values, so unassigning a task needs its own request. */
  async updateTask(id: string, input: UpdateTaskInput): Promise<Task> {
    return this.executeWithErrorHandling(
      `PATCH ${this.baseURL}/${id}`,
      this.instance
        .patch<JsonApiResponseDocument>(`/${id}`, input)
        .then((response) => this.mapOne(response.data)),
    );
  }

  async findInboxReadState(
    signal?: AbortSignal,
    options: { countOnly?: boolean } = {},
  ): Promise<IWorkspaceInboxReadState> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      '/inbox/read-state',
      {
        params: options.countOnly ? { countOnly: 'true' } : undefined,
        signal,
      },
    );
    return this.extractResource<IWorkspaceInboxReadState>(response.data);
  }

  async markInboxRead(
    reads: IWorkspaceInboxRead[],
  ): Promise<IWorkspaceInboxReadState> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      '/inbox/read-state',
      { reads },
    );
    return this.extractResource<IWorkspaceInboxReadState>(response.data);
  }

  async markAllInboxRead(): Promise<IWorkspaceInboxReadState> {
    const response =
      await this.instance.patch<JsonApiResponseDocument>('/inbox/read-all');
    return this.extractResource<IWorkspaceInboxReadState>(response.data);
  }

  async getInbox(limit?: number): Promise<Task[]> {
    return this.list({ limit, view: 'inbox' } as ListTasksParams);
  }

  async approve(id: string): Promise<Task> {
    return this.executeWithErrorHandling(
      `PATCH ${this.baseURL}/${id}`,
      this.instance
        .patch<JsonApiResponseDocument>(`/${id}`, { reviewState: 'approved' })
        .then((response) => this.mapOne(response.data)),
    );
  }

  async requestChanges(id: string, reason: string): Promise<Task> {
    return this.executeWithErrorHandling(
      `PATCH ${this.baseURL}/${id}`,
      this.instance
        .patch<JsonApiResponseDocument>(`/${id}`, {
          reason,
          reviewState: 'changes_requested',
        })
        .then((response) => this.mapOne(response.data)),
    );
  }

  async dismiss(id: string, reason?: string): Promise<Task> {
    return this.executeWithErrorHandling(
      `PATCH ${this.baseURL}/${id}`,
      this.instance
        .patch<JsonApiResponseDocument>(`/${id}`, {
          reason,
          reviewState: 'dismissed',
        })
        .then((response) => this.mapOne(response.data)),
    );
  }

  async ensurePlanningThread(id: string): Promise<TaskPlanThreadResponse> {
    return this.executeWithErrorHandling(
      `POST ${this.baseURL}/${id}/plan-thread`,
      this.instance
        .post<TaskPlanThreadResponse>(`/${id}/plan-thread`)
        .then((response) => response.data),
    );
  }

  async createChildTasks(id: string): Promise<Task[]> {
    return this.executeWithErrorHandling(
      `POST ${this.baseURL}/${id}/children`,
      this.instance
        .post<JsonApiResponseDocument>(`/${id}/children`)
        .then((response) => this.mapMany(response.data)),
    );
  }

  async keepOutput(id: string, outputId: string): Promise<Task> {
    return this.executeWithErrorHandling(
      `PATCH ${this.baseURL}/${id}/outputs/${outputId}`,
      this.instance
        .patch<JsonApiResponseDocument>(`/${id}/outputs/${outputId}`, {
          isKept: true,
        })
        .then((response) => this.mapOne(response.data)),
    );
  }

  async unkeepOutput(id: string, outputId: string): Promise<Task> {
    return this.executeWithErrorHandling(
      `PATCH ${this.baseURL}/${id}/outputs/${outputId}`,
      this.instance
        .patch<JsonApiResponseDocument>(`/${id}/outputs/${outputId}`, {
          isKept: false,
        })
        .then((response) => this.mapOne(response.data)),
    );
  }

  async trashOutput(id: string, outputId: string): Promise<Task> {
    return this.executeWithErrorHandling(
      `DELETE ${this.baseURL}/${id}/outputs/${outputId}`,
      this.instance
        .delete<JsonApiResponseDocument>(`/${id}/outputs/${outputId}`)
        .then((response) => this.mapOne(response.data)),
    );
  }
}
