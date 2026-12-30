import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { WorkflowExecutionTrigger } from '@genfeedai/contracts';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  buildEvergreenExpansionWorkflowDefinition,
  EVERGREEN_EXPANSION_ACTION_ID,
  EVERGREEN_EXPANSION_WORKFLOW_ID,
} from '@workers/services/post-repeat-workflow-definition';
import { ReleaseRecurrenceMaterializerService } from '@workers/services/release-recurrence-materializer.service';

@Injectable()
export class PostRepeatSchedulerService implements OnModuleInit {
  constructor(
    private readonly systemWorkflowRunner: SystemWorkflowRunnerService,
    private readonly releaseRecurrenceMaterializerService: ReleaseRecurrenceMaterializerService,
  ) {}

  onModuleInit(): void {
    this.systemWorkflowRunner.registerAction(
      EVERGREEN_EXPANSION_ACTION_ID,
      async ({ input, provenance }) => {
        const groupId = String(input.groupId ?? '');
        const organizationId = String(input.organizationId ?? '');
        if (!groupId || !organizationId) {
          throw new Error(
            'Evergreen release expansion requires groupId and organizationId',
          );
        }
        return this.releaseRecurrenceMaterializerService.materializeNext({
          groupId,
          organizationId,
          workflowExecutionId: provenance.executionId,
        });
      },
    );
    this.systemWorkflowRunner.registerWorkflow(
      buildEvergreenExpansionWorkflowDefinition(),
    );
  }

  /** Creates the next occurrence of a release that recurs. */
  async materializeRecurrence(post: PostEntity): Promise<void> {
    const groupId = post.groupId ?? undefined;
    const organizationId = post.organizationId;
    if (
      !groupId ||
      !organizationId ||
      !(await this.releaseRecurrenceMaterializerService.shouldMaterialize({
        groupId,
        organizationId,
      }))
    ) {
      return;
    }

    await this.systemWorkflowRunner.runWorkflow({
      actionType: EVERGREEN_EXPANSION_WORKFLOW_ID,
      canonicalId: EVERGREEN_EXPANSION_WORKFLOW_ID,
      inputValues: {
        groupId,
        organizationId,
        sourcePostId: post.id.toString(),
      },
      organizationId,
      source: 'PostRepeatSchedulerService.materializeRecurrence',
      trigger: WorkflowExecutionTrigger.SCHEDULED,
      userId: post.userId,
    });
  }
}
