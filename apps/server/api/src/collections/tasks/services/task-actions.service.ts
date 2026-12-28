import { randomUUID } from 'node:crypto';
import type { WorkflowInitiatingActor } from '@api/authorization/brand-access/workflow-actor.util';
import { TaskFeedbackMemoryAdapterService } from '@api/collections/agent-memories/services/task-feedback-memory-adapter.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { TaskDocument } from '@api/collections/tasks/schemas/task.schema';
import type { TaskConditionalPatch } from '@api/collections/tasks/services/task-persistence.util';
import type { TasksService } from '@api/collections/tasks/services/tasks.service';
import { TASKS_SERVICE } from '@api/collections/tasks/tasks.tokens';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { scopedWhere } from '@api/index';
import { CollaborationAlertsService } from '@api/services/collaboration-alerts/collaboration-alerts.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { TaskStatus } from '@genfeedai/contracts/interfaces';
import {
  buildWorkspaceTaskRealtimeSnapshot,
  serializeWorkspaceTaskProgress,
  type WorkspaceTaskProgressSnapshot,
} from '@genfeedai/serializers';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';

export type TaskEventInput = {
  payload?: Record<string, unknown>;
  timestamp?: Date;
  type: string;
};

type TaskRealtimePayload = {
  event: {
    id: string;
    payload?: Record<string, unknown>;
    timestamp: string;
    type: string;
  };
  organizationId: string;
  progress: WorkspaceTaskProgressSnapshot;
  task: Record<string, unknown>;
  taskId: string;
  userId: string;
};

/** Review-request tasks are titled "Review: <asset>" (#9945). */
const REVIEW_TITLE_PREFIX = /^Review:\s*/;

type OutputIdArrayField = 'approvedOutputIds' | 'linkedOutputIds';

/**
 * Review-gate transitions, output-array mutations, and the realtime
 * event-broadcast machinery for tasks. Extracted out of `TasksService` so the
 * latter stays a thin persistence/CRUD/lifecycle surface. `TasksService` keeps
 * thin delegators to these methods, so the HTTP contract is unchanged.
 */
@Traced()
@Injectable()
export class TaskActionsService {
  constructor(
    @Inject(TASKS_SERVICE)
    private readonly tasksService: TasksService,
    private readonly ingredientsService: IngredientsService,
    private readonly notificationsPublisher: NotificationsPublisherService,
    private readonly taskFeedbackMemoryAdapter: TaskFeedbackMemoryAdapterService,
    private readonly collaborationAlerts: CollaborationAlertsService,
  ) {}

  async approve(
    id: string,
    organizationId: string,
    userId?: string,
    initiatingActor?: WorkflowInitiatingActor,
  ): Promise<TaskDocument> {
    const task = await this.tasksService.requireTask(id, organizationId);
    const updated = await this.applyReviewTransition(id, {
      completedAt: new Date(),
      reviewState: 'approved',
      status: 'done',
      dismissedReason: null,
      failureReason: null,
      requestedChangesReason: null,
    });
    const actorUserId = this.resolveActorUserId(userId, task.assigneeUserId);
    await this.appendEventAndBroadcast(
      updated,
      organizationId,
      actorUserId ?? '',
      {
        type: 'task_approved',
      },
    );
    await this.alertRequester(updated, organizationId, actorUserId, {
      decision: 'approved',
    });
    await this.taskFeedbackMemoryAdapter.captureFromTaskReview({
      ...(initiatingActor ? { initiatingActor } : {}),
      decision: 'approved',
      organizationId,
      task: updated,
      ...this.buildActorUserIdPayload(actorUserId),
    });
    return updated;
  }

  async requestChanges(
    id: string,
    organizationId: string,
    userId: string,
    reason: string,
    initiatingActor?: WorkflowInitiatingActor,
  ): Promise<TaskDocument> {
    await this.tasksService.requireTask(id, organizationId);
    const updated = await this.applyReviewTransition(id, {
      requestedChangesReason: reason,
      reviewState: 'changes_requested',
      status: 'in_review',
      dismissedReason: null,
    });
    await this.appendEventAndBroadcast(updated, organizationId, userId, {
      payload: { reason },
      type: 'task_changes_requested',
    });
    await this.alertRequester(updated, organizationId, userId, {
      decision: 'changes_requested',
      reason,
    });
    await this.taskFeedbackMemoryAdapter.captureFromTaskReview({
      ...(initiatingActor ? { initiatingActor } : {}),
      decision: 'changes_requested',
      note: reason,
      organizationId,
      task: updated,
      userId,
    });
    return updated;
  }

  /**
   * Tells the person who asked for a review what the reviewer decided (#9947).
   * Only a review of a Library asset carries the asset the alert links to; any
   * other task decision stays in the task's own event stream.
   */
  private async alertRequester(
    task: TaskDocument,
    organizationId: string,
    reviewerUserId: string | undefined,
    decision: { decision: 'approved' | 'changes_requested'; reason?: string },
  ): Promise<void> {
    const ingredient = task.linkedEntities?.find(
      (entity) => entity.entityModel === 'Ingredient',
    );
    if (!ingredient || !reviewerUserId || !task.userId) return;
    await this.collaborationAlerts.notifyReviewDecided({
      actorUserId: reviewerUserId,
      brandId: task.brandId,
      decision: decision.decision,
      ingredientId: ingredient.entityId,
      label: task.title.replace(REVIEW_TITLE_PREFIX, ''),
      organizationId,
      reason: decision.reason,
      recipientUserId: task.userId,
      taskId: task.id,
    });
  }

  async dismiss(
    id: string,
    organizationId: string,
    userId: string,
    reason?: string,
    initiatingActor?: WorkflowInitiatingActor,
  ): Promise<TaskDocument> {
    await this.tasksService.requireTask(id, organizationId);
    const updated = await this.applyReviewTransition(id, {
      dismissedAt: new Date(),
      dismissedReason: reason ?? null,
      reviewState: 'dismissed',
      status: 'cancelled',
      failureReason: null,
      requestedChangesReason: null,
    });
    await this.appendEventAndBroadcast(updated, organizationId, userId, {
      payload: reason ? { reason } : undefined,
      type: 'task_dismissed',
    });
    await this.taskFeedbackMemoryAdapter.captureFromTaskReview({
      ...(initiatingActor ? { initiatingActor } : {}),
      decision: 'dismissed',
      note: reason,
      organizationId,
      task: updated,
      userId,
    });
    return updated;
  }

  async keepOutput(
    id: string,
    outputId: string,
    organizationId: string,
    userId?: string,
    initiatingActor?: WorkflowInitiatingActor,
  ): Promise<TaskDocument> {
    const task = await this.requireLinkedOutputTask(
      id,
      organizationId,
      outputId,
    );
    const updated = await this.mutateOutputIdArray(
      id,
      organizationId,
      'approvedOutputIds',
      'add',
      outputId,
    );
    const actorUserId = this.resolveActorUserId(userId, task.assigneeUserId);
    await this.appendEventAndBroadcast(
      updated,
      organizationId,
      actorUserId ?? '',
      {
        payload: { outputId },
        type: 'output_kept',
      },
    );
    await this.taskFeedbackMemoryAdapter.captureFromTaskReview({
      ...(initiatingActor ? { initiatingActor } : {}),
      decision: 'output_kept',
      organizationId,
      outputId,
      task: updated,
      ...this.buildActorUserIdPayload(actorUserId),
    });
    return updated;
  }

  async unkeepOutput(
    id: string,
    outputId: string,
    organizationId: string,
  ): Promise<TaskDocument> {
    const task = await this.requireLinkedOutputTask(
      id,
      organizationId,
      outputId,
    );
    const updated = await this.mutateOutputIdArray(
      id,
      organizationId,
      'approvedOutputIds',
      'remove',
      outputId,
    );
    const userId = task.assigneeUserId ?? '';
    await this.appendEventAndBroadcast(updated, organizationId, userId, {
      payload: { outputId },
      type: 'output_unkept',
    });
    return updated;
  }

  async trashOutput(
    id: string,
    outputId: string,
    organizationId: string,
    userId?: string,
    initiatingActor?: WorkflowInitiatingActor,
  ): Promise<TaskDocument> {
    const task = await this.requireLinkedOutputTask(
      id,
      organizationId,
      outputId,
    );
    const ingredient = await this.ingredientsService.findOneSelect(
      scopedWhere(organizationId, { id: outputId }),
      { id: true },
    );
    if (!ingredient) throw new NotFoundException('Ingredient', outputId);
    await this.ingredientsService.patch(outputId, { isDeleted: true });
    const updated = await this.mutateOutputIdArray(
      id,
      organizationId,
      'approvedOutputIds',
      'remove',
      outputId,
    );
    const actorUserId = this.resolveActorUserId(userId, task.assigneeUserId);
    await this.appendEventAndBroadcast(
      updated,
      organizationId,
      actorUserId ?? '',
      {
        payload: { outputId },
        type: 'output_trashed',
      },
    );
    await this.taskFeedbackMemoryAdapter.captureFromTaskReview({
      ...(initiatingActor ? { initiatingActor } : {}),
      decision: 'output_trashed',
      organizationId,
      outputId,
      task: updated,
      ...this.buildActorUserIdPayload(actorUserId),
    });
    return updated;
  }

  async attachOutput(
    id: string,
    outputId: string,
    organizationId: string,
    userId: string,
  ): Promise<TaskDocument> {
    await this.tasksService.requireTask(id, organizationId);
    const updated = await this.mutateOutputIdArray(
      id,
      organizationId,
      'linkedOutputIds',
      'add',
      outputId,
    );
    await this.appendEventAndBroadcast(updated, organizationId, userId, {
      payload: { outputId },
      type: 'output_attached',
    });
    return updated;
  }

  async recordTaskEvent(
    id: string,
    organizationId: string,
    userId: string,
    event: TaskEventInput,
    patch: Record<string, unknown> = {},
  ): Promise<TaskDocument> {
    const task = await this.tasksService.requireTask(id, organizationId);
    const updated = await this.patchTaskAndReturn(id, organizationId, patch);
    await this.appendEventAndBroadcast(
      updated ?? task,
      organizationId,
      userId,
      event,
    );
    return updated ?? task;
  }

  /**
   * Like `recordTaskEvent`, but the patch applies only while the task still
   * matches `expected`. When it no longer matches, nothing is written, no event
   * is appended and null is returned.
   */
  async recordTaskEventIfMatches(
    id: string,
    organizationId: string,
    userId: string,
    event: TaskEventInput,
    patch: TaskConditionalPatch,
    expected: { rollupLeaseOwner?: string; status: TaskStatus },
  ): Promise<TaskDocument | null> {
    const updated = await this.tasksService.patchIfMatches(
      id,
      organizationId,
      expected,
      patch,
    );
    if (!updated) return null;
    await this.appendEventAndBroadcast(updated, organizationId, userId, event);
    return updated;
  }

  /**
   * Update a task and return it, or throw the canonical not-found. Shared by
   * the review-action methods (approve / requestChanges / dismiss).
   */
  private async applyReviewTransition(
    id: string,
    data: Record<string, unknown>,
  ): Promise<TaskDocument> {
    return this.tasksService.patch(id, data);
  }

  /**
   * Add/remove an outputId on a task's id-array field (dedup on add, filter on
   * remove). Shared by keepOutput / unkeepOutput / trashOutput / attachOutput.
   */
  private async mutateOutputIdArray(
    id: string,
    organizationId: string,
    field: OutputIdArrayField,
    op: 'add' | 'remove',
    outputId: string,
  ): Promise<TaskDocument> {
    const current = await this.tasksService.requireTask(id, organizationId);
    const existingIds = current[field] ?? [];
    const nextIds =
      op === 'add'
        ? Array.from(new Set([...existingIds, outputId]))
        : existingIds.filter((oid) => oid !== outputId);
    return this.tasksService.patch(id, { [field]: nextIds });
  }

  private async patchTaskAndReturn(
    id: string,
    organizationId: string,
    patch: Record<string, unknown>,
  ): Promise<TaskDocument | null> {
    if (Object.keys(patch).length === 0) {
      return this.tasksService.findOne(scopedWhere(organizationId, { id }));
    }
    return this.tasksService.patch(id, patch);
  }

  private async requireLinkedOutputTask(
    id: string,
    organizationId: string,
    outputId: string,
  ): Promise<TaskDocument> {
    const task = await this.tasksService.requireTask(id, organizationId);
    const linkedOutputIds = task.linkedOutputIds ?? [];
    const isLinked = linkedOutputIds.some(
      (linkedOutputId) => linkedOutputId.toString() === outputId,
    );
    if (!isLinked)
      throw new BadRequestException(
        'This output is not linked to the requested task.',
      );
    return task;
  }

  private buildActorUserIdPayload(userId?: string): { userId?: string } {
    return userId ? { userId } : {};
  }

  private resolveActorUserId(
    ...candidates: Array<string | undefined>
  ): string | undefined {
    for (const candidate of candidates) {
      const normalized = candidate?.trim();
      if (normalized) {
        return normalized;
      }
    }

    return undefined;
  }

  private createTaskEventEntry(input: TaskEventInput): {
    createdAt: Date;
    id: string;
    payload?: Record<string, unknown>;
    timestamp: Date;
    type: string;
  } {
    const now = input.timestamp ?? new Date();
    return {
      createdAt: now,
      id: randomUUID(),
      payload: input.payload,
      timestamp: now,
      type: input.type,
    };
  }

  private async appendEventAndBroadcast(
    task: TaskDocument,
    organizationId: string,
    userId: string,
    eventInput: TaskEventInput,
  ): Promise<void> {
    const entry = this.createTaskEventEntry(eventInput);
    const taskId = (task as Record<string, unknown>).id as string;

    const eventDoc = {
      createdAt: entry.createdAt,
      id: entry.id,
      payload: entry.payload,
      timestamp: entry.timestamp,
      type: entry.type,
      userId: userId || undefined,
    };

    const current = await this.tasksService.requireTask(taskId, organizationId);
    const currentStream = current.eventStream ?? [];
    const newStream = [...currentStream, eventDoc];
    const updated = await this.tasksService.patch(taskId, {
      eventStream: newStream,
    });

    const payload: TaskRealtimePayload = {
      event: {
        id: entry.id,
        payload: entry.payload,
        timestamp: entry.timestamp.toISOString(),
        type: entry.type,
      },
      organizationId,
      progress: serializeWorkspaceTaskProgress(updated.progress),
      task: buildWorkspaceTaskRealtimeSnapshot(
        updated as unknown as Parameters<
          typeof buildWorkspaceTaskRealtimeSnapshot
        >[0],
      ),
      taskId,
      userId,
    };

    await Promise.all([
      this.notificationsPublisher.emit(
        WebSocketPaths.workspaceTask(taskId),
        payload,
        { brandId: updated.brandId, organizationId, startedBy: updated.userId },
      ),
      this.notificationsPublisher.emit(
        WebSocketPaths.workspaceTaskOverview(organizationId),
        payload,
        { brandId: updated.brandId, organizationId, startedBy: updated.userId },
      ),
    ]);
  }
}
