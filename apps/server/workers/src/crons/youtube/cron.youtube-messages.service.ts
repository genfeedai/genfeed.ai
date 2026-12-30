import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { MAX_FOR_EACH_ITEMS } from '@api/collections/workflows/system-workflow-for-each.util';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { WorkflowExecutionTrigger } from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { CredentialPlatform as PrismaCredentialPlatform } from '@genfeedai/prisma';
import { PrismaService } from '@libs/prisma/prisma.service';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  buildYoutubeCommentsSweepDefinition,
  YOUTUBE_MAINTENANCE_ACTION_IDS,
} from '@workers/crons/youtube/youtube-maintenance-workflow-definition';
import { sweepExpiryMs } from '@workers/scheduling/sweep-expiry.util';

const YOUTUBE_MESSAGES_SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const SYSTEM_MAINTENANCE_PRINCIPAL_ID = 'genfeed-public-tools';

type YoutubeCommentsSweepRequest = {
  /** The last channel of the page before; absent on the first page. */
  afterId?: string;
  requestedAt: string;
};

type YoutubeCommentSweepRequest = {
  brandId: string;
  credentialId: string;
  organizationId: string;
};

@Injectable()
export class CronYoutubeMessagesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly systemWorkflowRunner: SystemWorkflowRunnerService,
    private readonly workflowQueue: WorkflowExecutionQueueService,
  ) {}

  onModuleInit(): void {
    this.systemWorkflowRunner.registerAction(
      YOUTUBE_MAINTENANCE_ACTION_IDS.DISCOVER_CREDENTIALS,
      ({ input }) =>
        this.discoverCredentials(input.request as YoutubeCommentsSweepRequest),
    );
    this.systemWorkflowRunner.registerWorkflow(
      buildYoutubeCommentsSweepDefinition(),
    );
  }

  /**
   * Fired hourly by the platform BullMQ schedule. Queues the comment sweep
   * only when at least one connected YouTube credential exists, so an empty
   * tick never persists a workflow execution row (#5634).
   */
  async syncYoutubeMessages(): Promise<void> {
    if ((await this.findConnectedCredentials(1)).length === 0) {
      return;
    }
    const now = new Date();
    const definition = buildYoutubeCommentsSweepDefinition();
    await this.workflowQueue.queueSystemWorkflow(
      {
        actionType: definition.canonicalId,
        canonicalId: definition.canonicalId,
        inputValues: { request: { requestedAt: now.toISOString() } },
        organizationId: SYSTEM_MAINTENANCE_PRINCIPAL_ID,
        source: 'youtube_messages_sweep',
        trigger: WorkflowExecutionTrigger.SCHEDULED,
        userId: SYSTEM_MAINTENANCE_PRINCIPAL_ID,
      },
      `youtube-comments-sweep-${Math.floor(now.getTime() / YOUTUBE_MESSAGES_SWEEP_INTERVAL_MS)}`,
      {
        attempts: 3,
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
        expireAfterMs: sweepExpiryMs(YOUTUBE_MESSAGES_SWEEP_INTERVAL_MS),
      },
    );
  }

  /**
   * One page of channels, and the request for the page after it when there is
   * one. That page is a sweep run of its own, so no number of channels stops a
   * sweep.
   */
  private async discoverCredentials({
    afterId,
    requestedAt,
  }: YoutubeCommentsSweepRequest): Promise<{
    continuations: YoutubeCommentsSweepRequest[];
    items: YoutubeCommentSweepRequest[];
  }> {
    const found = await this.findConnectedCredentials(
      MAX_FOR_EACH_ITEMS + 1,
      afterId,
    );
    const items = found.slice(0, MAX_FOR_EACH_ITEMS);
    const last = items.at(-1);
    return {
      continuations:
        last && found.length > items.length
          ? [{ afterId: last.credentialId, requestedAt }]
          : [],
      items,
    };
  }

  private async findConnectedCredentials(
    take: number,
    afterId?: string,
  ): Promise<YoutubeCommentSweepRequest[]> {
    const credentials = await this.prisma.credential.findMany({
      orderBy: { id: 'asc' },
      select: { brandId: true, id: true, organizationId: true },
      take,
      where: {
        brandId: { not: null },
        isConnected: true,
        isDeleted: false,
        // A deleted organization has no tenant to run as.
        organization: { is: { isDeleted: false } },
        organizationId: { not: null },
        platform: PrismaCredentialPlatform.YOUTUBE,
        id: afterId ? { gt: afterId } : undefined,
      },
    });
    return credentials.flatMap((credential) =>
      credential.organizationId && credential.brandId
        ? [
            {
              brandId: credential.brandId,
              credentialId: credential.id,
              organizationId: credential.organizationId,
            },
          ]
        : [],
    );
  }
}
