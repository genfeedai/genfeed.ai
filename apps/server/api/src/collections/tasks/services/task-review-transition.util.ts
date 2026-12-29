import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { toWorkflowActor } from '@api/authorization/brand-access/workflow-actor.util';
import { resolveKnowledgeActor } from '@api/collections/contexts/utils/knowledge-actor.util';
import type { UpdateTaskDto } from '@api/collections/tasks/dto/update-task.dto';
import { type TaskDocument } from '@api/collections/tasks/schemas/task.schema';
import type { TaskReviewAccessService } from '@api/collections/tasks/services/task-review-access.service';
import type { TasksService } from '@api/collections/tasks/services/tasks.service';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { buildReviewInboxItemId } from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { traced } from '@libs/tracing/traced';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import type { Request } from 'express';

export const applyTaskReviewTransition = traced(
  'applyTaskReviewTransition',
  async (
    {
      tasksService,
      taskReviewAccess,
      moduleRef,
    }: {
      tasksService: TasksService;
      taskReviewAccess: TaskReviewAccessService;
      moduleRef: ModuleRef;
    },
    request: Request,
    user: User,
    id: string,
    updateDto: UpdateTaskDto,
  ): Promise<TaskDocument> => {
    const { reviewState, reason, ...rest } = updateDto;
    // Fields the request left out still arrive as own `undefined` properties.
    if (Object.values(rest).some((value) => value !== undefined)) {
      throw new BadRequestException(
        'A reviewState transition cannot be combined with other field updates.',
      );
    }

    const organization = user.organizationId;
    const userId = user.userId ?? user.id;
    await taskReviewAccess.assertCanDecideTask(user, id, reviewState);

    const task = await tasksService.findOneSelect(
      scopedWhere(organization, { id }),
      { config: true },
    );
    const config = task?.config;
    if (isRecord(config) && config.source === 'review-gate') {
      const { workflowId, workflowExecutionId: executionId, nodeId } = config;
      if (
        typeof workflowId !== 'string' ||
        typeof executionId !== 'string' ||
        typeof nodeId !== 'string'
      ) {
        throw new BadRequestException('Missing workflow review link.');
      }
      // The workflow notifier already depends on tasks. Resolve the inbox
      // lazily so task-only workers need no dependency on the execution graph.
      const { ReviewInboxService } = await import(
        '@api/collections/review-inbox/services/review-inbox.service'
      );
      const { ReviewInboxDecisionService } = await import(
        '@api/collections/review-inbox/services/review-inbox-decision.service'
      );
      const inbox = moduleRef.get(ReviewInboxService, { strict: false });
      const decisions = moduleRef.get(ReviewInboxDecisionService, {
        strict: false,
      });
      const access = await inbox.resolveViewerAccess(
        Object.assign(request, { user }),
        resolveTenantReadScope(user),
      );
      const approved = reviewState === 'approved';
      const result = await decisions.decide(
        user,
        access,
        {
          decision: approved ? 'approve' : 'reject',
          itemId: buildReviewInboxItemId({
            kind: 'workflow_review_gate',
            executionId,
            nodeId,
          }),
          reason,
        },
        { taskId: id, workflowId },
      );
      // The gate owns task closure. Never apply a second task transition.
      const closed = await tasksService.findOne(
        scopedWhere(organization, { id }),
      );
      if (
        result.status !== (approved ? 'approved' : 'rejected') ||
        closed?.reviewState !== (approved ? 'approved' : 'dismissed')
      ) {
        throw new ConflictException(
          'Workflow and task review states do not match. Refresh before continuing.',
        );
      }
      return closed;
    }

    let doc: TaskDocument;
    switch (reviewState) {
      case 'approved':
        doc = await tasksService.approve(
          id,
          organization,
          userId,
          toWorkflowActor(resolveKnowledgeActor(user)),
        );
        break;
      case 'changes_requested':
        doc = await tasksService.requestChanges(
          id,
          organization,
          userId,
          reason ?? '',
          toWorkflowActor(resolveKnowledgeActor(user)),
        );
        break;
      case 'dismissed':
        doc = await tasksService.dismiss(
          id,
          organization,
          userId,
          reason,
          toWorkflowActor(resolveKnowledgeActor(user)),
        );
        break;
      default:
        throw new BadRequestException('Unsupported reviewState transition.');
    }

    return doc;
  },
);
