import { loadOrganizationAccountCheck } from '@api/collections/credentials/utils/organization-account.util';
import type { ReplyBotConfigDocument } from '@api/collections/reply-bot-configs/schemas/reply-bot-config.schema';
import { ReplyBotConfigsService } from '@api/collections/reply-bot-configs/services/reply-bot-configs.service';
import { TwitterSocialAdapter } from '@api/collections/workflows/services/adapters/twitter-social.adapter';
import { YoutubeSocialAdapter } from '@api/collections/workflows/services/adapters/youtube-social.adapter';
import { AUTOMATION_WORKFLOW_IDS } from '@api/collections/workflows/services/automation-workflow-definitions';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import type { TriggerEvent } from '@api/collections/workflows/services/workflow-executor.service';
import {
  socialTriggerJobId,
  writeWorkflowPollState,
} from '@api/collections/workflows/services/workflow-poll-state';
import { scopedWhere } from '@api/index';
import { CacheService } from '@api/services/cache/cache.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  Platform,
  WorkflowLifecycle,
  WorkflowStatus,
} from '@genfeedai/contracts';
import type { Workflow } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const SOCIAL_TRIGGER_TYPES = [
  'mentionTrigger',
  'newLikeTrigger',
  'newFollowerTrigger',
  'newRepostTrigger',
  'commentTrigger',
  'keywordTrigger',
  'engagementTrigger',
] as const;

/** An event older than this moves the cursor but starts no run. */
const SOCIAL_TRIGGER_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type SocialTriggerType = (typeof SOCIAL_TRIGGER_TYPES)[number];
type ReplyPollingAction =
  | typeof AUTOMATION_WORKFLOW_IDS.REPLY_BOTS
  | typeof AUTOMATION_WORKFLOW_IDS.SOCIAL_TRIGGERS;

type WorkflowNode = {
  data?: { config?: Record<string, unknown>; label?: string };
  id: string;
  type: string;
};
type WorkflowWithNodes = Workflow & { nodes: WorkflowNode[] };

type WorkflowConfig = {
  metadata?: {
    pollState?: PollState;
  };
  [key: string]: unknown;
};

interface PollState {
  [nodeId: string]: PollState | string | null | undefined;
  lastPolledAt?: string;
}

interface ReplyBotTarget {
  credentialId: string;
  organizationId: string;
}

export interface ReplyPollingWorkflowResult {
  action: ReplyPollingAction;
  checked: number;
  errors: number;
  organizationId: string;
  reason?: string;
  skipped: number;
  status: 'completed' | 'skipped';
  triggered: number;
}

@Traced()
@Injectable()
export class ReplyPollingWorkflowService {
  private readonly logContext = 'ReplyPollingWorkflowService';

  constructor(
    private readonly replyBotConfigsService: ReplyBotConfigsService,
    private readonly prisma: PrismaService,
    private readonly executionQueue: WorkflowExecutionQueueService,
    private readonly twitterAdapter: TwitterSocialAdapter,
    private readonly youtubeAdapter: YoutubeSocialAdapter,
    private readonly configService: ConfigService,
    private readonly cacheService: CacheService,
    private readonly logger: LoggerService,
  ) {}

  async beginReplyBotPolling(
    organizationId: string,
  ): Promise<Record<string, unknown>> {
    const action = AUTOMATION_WORKFLOW_IDS.REPLY_BOTS;
    const lockKey = this.lockKey(action, organizationId);
    const acquired = await this.cacheService.acquireLock(lockKey, 600);
    return { acquired, lockKey, organizationId };
  }

  async discoverReplyBotTargets(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (this.readRecord(input.state).acquired !== true)
      return { baseInput: { organizationId }, items: [] };
    const items = await this.findReplyBotTargets(organizationId);
    return { baseInput: { organizationId }, items };
  }

  prepareReplyBotTarget(
    organizationId: string,
    input: Record<string, unknown>,
  ): Record<string, unknown> {
    const target = this.readRecord(input.item);
    const credentialId = this.requiredString(
      target.credentialId,
      'credentialId',
    );
    return { credentialId, organizationId };
  }

  finalizeReplyBotTarget(
    input: Record<string, unknown>,
  ): Record<string, unknown> {
    const results = Array.isArray(input.results)
      ? (input.results as Array<Record<string, unknown>>)
      : [];
    return {
      errors: results.reduce(
        (total, result) =>
          total + (typeof result.errors === 'number' ? result.errors : 0),
        0,
      ),
      status: 'processed',
      triggered: results.reduce(
        (total, result) =>
          total +
          (typeof result.repliesSent === 'number' ? result.repliesSent : 0),
        0,
      ),
    };
  }

  async beginSocialTriggerPolling(
    organizationId: string,
  ): Promise<Record<string, unknown>> {
    const enabled = this.configService.isDevSchedulersEnabled;
    const lockKey = this.lockKey(
      AUTOMATION_WORKFLOW_IDS.SOCIAL_TRIGGERS,
      organizationId,
    );
    const acquired =
      enabled && (await this.cacheService.acquireLock(lockKey, 300));
    return { acquired, enabled, lockKey, organizationId };
  }

  async discoverSocialTriggerWorkflows(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (this.readRecord(input.state).acquired !== true)
      return { baseInput: { organizationId }, items: [] };
    const workflows =
      await this.findWorkflowsWithSocialTriggers(organizationId);
    const items = workflows.flatMap((workflow) =>
      workflow.nodes
        .filter((node) => this.isSocialTrigger(node))
        .map((node) => ({
          node: { id: node.id, type: node.type },
          workflow: { id: workflow.id },
        })),
    );
    return { baseInput: { organizationId }, items };
  }

  /** The item only names the workflow and step; both are read back from it. */
  async processSocialTriggerWorkflow(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const item = this.readRecord(input.item);
    const workflowId = this.requiredString(
      this.readRecord(item.workflow).id,
      'item.workflow.id',
    );
    const nodeId = this.requiredString(
      this.readRecord(item.node).id,
      'item.node.id',
    );
    const [workflow] = await this.findWorkflowsWithSocialTriggers(
      organizationId,
      workflowId,
    );
    const node = workflow?.nodes.find(
      (candidate) => candidate.id === nodeId && this.isSocialTrigger(candidate),
    );
    // Unpublished, removed or edited since discovery: there is nothing to poll.
    if (!workflow || !node) {
      return { errors: 0, status: 'processed', triggered: 0 };
    }
    const wfConfig = (workflow.config as WorkflowConfig) ?? {};
    const pollState: PollState = wfConfig.metadata?.pollState ?? {};
    let nextEventId: string | undefined;
    const workflowUserId = this.requiredString(
      workflow.userId,
      'workflow.userId',
    );
    let triggered = false;
    let errors = 0;
    try {
      const previousEventId = pollState[node.id];
      const result = await this.checkTrigger(
        workflow,
        node,
        typeof previousEventId === 'string' ? previousEventId : null,
      );
      if (result) {
        if (
          !this.isStaleEvent(result.data) &&
          !(await this.isByOrganizationAccount(
            organizationId,
            result.platform,
            result.data,
          ))
        ) {
          const triggerEvent: TriggerEvent = {
            data: result.data,
            organizationId,
            platform: result.platform,
            type: node.type,
            userId: workflowUserId,
          };
          // Enqueue first, advance the cursor second: a crash in between
          // re-delivers the event, which the job id makes a no-op.
          await this.executionQueue.queueTriggerEvent(triggerEvent, {
            jobId: socialTriggerJobId(workflow.id, node.id, result.lastEventId),
          });
          triggered = true;
        }
        nextEventId = result.lastEventId;
      }
    } catch (error) {
      this.logger.error(`${this.logContext} social polling failed`, {
        error,
        workflowId: workflow.id,
      });
      errors = 1;
    }
    await writeWorkflowPollState(this.prisma, {
      lastEventId: nextEventId,
      nodeId: node.id,
      organizationId,
      polledAt: new Date().toISOString(),
      workflowId: workflow.id,
    });
    return {
      errors,
      status: errors === 0 ? 'processed' : 'failed',
      triggered: triggered ? 1 : 0,
    };
  }

  /**
   * Mentions, comments and keyword matches carry the time they were posted.
   * Followers, likes, reposts and engagement have no platform time to check.
   */
  private isStaleEvent(data: Record<string, unknown>): boolean {
    const postedAt = data.mentionedAt ?? data.commentedAt ?? data.detectedAt;
    if (typeof postedAt !== 'string' && !(postedAt instanceof Date)) {
      return false;
    }
    return (
      Date.now() - new Date(postedAt).getTime() > SOCIAL_TRIGGER_MAX_AGE_MS
    );
  }

  /** Mentions, comments and keyword matches name who wrote them. */
  private async isByOrganizationAccount(
    organizationId: string,
    platform: string,
    data: Record<string, unknown>,
  ): Promise<boolean> {
    const externalId = this.optionalString(data.authorId);
    const handle = this.optionalString(data.authorUsername);
    if (!externalId && !handle) return false;
    const isOrganizationAccount = await loadOrganizationAccountCheck(
      this.prisma,
      organizationId,
      platform,
    );
    return isOrganizationAccount({ externalId, handle });
  }

  async finalizePolling(
    action: ReplyPollingAction,
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<ReplyPollingWorkflowResult> {
    const state = this.readRecord(input.state);
    const results = this.readBatchResults(input.batch).map((entry) =>
      this.readRecord(entry.result),
    );
    if (state.acquired === true)
      await this.cacheService.releaseLock(this.lockKey(action, organizationId));
    if (state.acquired !== true) {
      const reason =
        action === AUTOMATION_WORKFLOW_IDS.REPLY_BOTS
          ? 'reply_bot_polling_locked'
          : state.enabled === false
            ? 'local_schedulers_disabled'
            : 'social_polling_locked';
      return this.skipped(action, organizationId, reason);
    }
    return {
      action,
      checked: results.length,
      errors: results.reduce(
        (sum, result) =>
          sum + (typeof result.errors === 'number' ? result.errors : 0),
        0,
      ),
      organizationId,
      skipped: results.length === 0 ? 1 : 0,
      status: 'completed',
      triggered: results.reduce(
        (sum, result) =>
          sum + (typeof result.triggered === 'number' ? result.triggered : 0),
        0,
      ),
    };
  }

  async failPolling(
    action: ReplyPollingAction,
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const acquired = this.readRecord(input.state).acquired === true;
    if (acquired)
      await this.cacheService.releaseLock(this.lockKey(action, organizationId));
    return { organizationId, released: acquired };
  }

  private async findReplyBotTargets(
    organizationId: string,
  ): Promise<ReplyBotTarget[]> {
    const configs = await this.replyBotConfigsService.find(
      scopedWhere(organizationId, { isActive: true }),
    );

    const targets = configs.reduce((result, config) => {
      const credentialId = this.readCredentialId(config);
      if (!credentialId) return result;
      result.set(`${organizationId}:${credentialId}`, {
        credentialId,
        organizationId,
      });
      return result;
    }, new Map<string, ReplyBotTarget>());
    return [...targets.values()];
  }

  private readCredentialId(config: ReplyBotConfigDocument): string | undefined {
    const configRecord = this.readRecord(config.config);
    return (
      this.optionalString(config.credential) ??
      this.optionalString(config.credentialId) ??
      this.optionalString(configRecord.credential) ??
      this.optionalString(configRecord.credentialId)
    );
  }

  private isSocialTrigger(node: WorkflowNode): boolean {
    return SOCIAL_TRIGGER_TYPES.includes(node.type as SocialTriggerType);
  }

  private async findWorkflowsWithSocialTriggers(
    organizationId: string,
    workflowId?: string,
  ): Promise<WorkflowWithNodes[]> {
    const workflows = await this.prisma.workflow.findMany({
      include: { currentVersion: { select: { graph: true } } },
      take: 200,
      where: scopedWhere(organizationId, {
        id: workflowId,
        lifecycle: WorkflowLifecycle.PUBLISHED,
        status: WorkflowStatus.ACTIVE,
      }),
    });

    return workflows
      .map((workflow): WorkflowWithNodes => {
        const graph = workflow.currentVersion?.graph;
        const nodes =
          graph !== null && typeof graph === 'object' && !Array.isArray(graph)
            ? (graph as { nodes?: unknown }).nodes
            : [];
        return {
          ...workflow,
          nodes: Array.isArray(nodes) ? (nodes as WorkflowNode[]) : [],
        };
      })
      .filter((workflow) =>
        workflow.nodes.some((node) => this.isSocialTrigger(node)),
      );
  }

  private checkTrigger(
    workflow: Workflow,
    node: WorkflowNode,
    lastEventId: string | null,
  ): Promise<{
    data: Record<string, unknown>;
    lastEventId: string;
    platform: string;
  } | null> {
    const config = node.data?.config || {};
    const orgId = workflow.organizationId;
    const platform = (config.platform as string) || 'twitter';

    switch (node.type as SocialTriggerType) {
      case 'mentionTrigger':
        return this.checkMentionTrigger(
          workflow,
          platform,
          config,
          lastEventId,
        );
      case 'newLikeTrigger':
        return this.checkLikeTrigger(orgId, platform, config, lastEventId);
      case 'newFollowerTrigger':
        return this.checkFollowerTrigger(
          workflow,
          platform,
          config,
          lastEventId,
        );
      case 'newRepostTrigger':
        return this.checkRepostTrigger(orgId, platform, config, lastEventId);
      case 'commentTrigger':
        return this.checkCommentTrigger(
          workflow,
          platform,
          config,
          lastEventId,
        );
      case 'keywordTrigger':
        return this.checkKeywordTrigger(orgId, platform, config, lastEventId);
      case 'engagementTrigger':
        return this.checkEngagementTrigger(
          orgId,
          platform,
          config,
          lastEventId,
        );
      default:
        return Promise.resolve(null);
    }
  }

  /** Whose account a trigger watches: the step's brand, else the workflow's. */
  private watchedAccount(workflow: Workflow, config: Record<string, unknown>) {
    return {
      brandId:
        this.optionalString(config.brandId) ??
        this.optionalString(workflow.brandId),
      credentialId: this.optionalString(config.credentialId),
      organizationId: workflow.organizationId,
    };
  }

  private async checkMentionTrigger(
    workflow: Workflow,
    platform: string,
    config: Record<string, unknown>,
    lastEventId: string | null,
  ): Promise<{
    data: Record<string, unknown>;
    lastEventId: string;
    platform: string;
  } | null> {
    const checker =
      platform === Platform.TWITTER
        ? this.twitterAdapter.createMentionChecker()
        : null;

    if (!checker) {
      return null;
    }

    const result = await checker({
      excludeKeywords: (config.excludeKeywords as string[]) || [],
      keywords: (config.keywords as string[]) || [],
      lastMentionId: lastEventId,
      ...this.watchedAccount(workflow, config),
      platform: platform as 'twitter' | 'instagram' | 'threads',
    });

    if (!result) {
      return null;
    }
    return {
      data: result as unknown as Record<string, unknown>,
      lastEventId: result.postId,
      platform,
    };
  }

  private async checkLikeTrigger(
    orgId: string,
    platform: string,
    config: Record<string, unknown>,
    lastEventId: string | null,
  ) {
    const checker =
      platform === Platform.TWITTER
        ? this.twitterAdapter.createLikeChecker()
        : null;

    if (!checker) {
      return null;
    }

    const result = await checker({
      lastLikeId: lastEventId,
      minLikerFollowerCount:
        (config.minLikerFollowerCount as number) || undefined,
      organizationId: orgId,
      platform: platform as 'twitter' | 'instagram',
      postIds: (config.postIds as string[]) || [],
    });

    if (!result) {
      return null;
    }
    return {
      data: result as unknown as Record<string, unknown>,
      lastEventId: result.likerId,
      platform,
    };
  }

  private async checkFollowerTrigger(
    workflow: Workflow,
    platform: string,
    config: Record<string, unknown>,
    lastEventId: string | null,
  ) {
    const checker =
      platform === Platform.TWITTER
        ? this.twitterAdapter.createFollowerChecker()
        : null;

    if (!checker) {
      return null;
    }

    const result = await checker({
      lastFollowerId: lastEventId,
      minFollowerCount: (config.minFollowerCount as number) || undefined,
      ...this.watchedAccount(workflow, config),
      platform: platform as 'twitter' | 'instagram',
    });

    if (!result) {
      return null;
    }
    return {
      data: result as unknown as Record<string, unknown>,
      lastEventId: result.followerId,
      platform,
    };
  }

  private async checkRepostTrigger(
    orgId: string,
    platform: string,
    config: Record<string, unknown>,
    lastEventId: string | null,
  ) {
    const checker =
      platform === Platform.TWITTER
        ? this.twitterAdapter.createRepostChecker()
        : null;

    if (!checker) {
      return null;
    }

    const result = await checker({
      lastRepostId: lastEventId,
      minReposterFollowerCount:
        (config.minReposterFollowerCount as number) || undefined,
      organizationId: orgId,
      platform: platform as 'twitter' | 'instagram',
      postIds: (config.postIds as string[]) || [],
    });

    if (!result) {
      return null;
    }
    return {
      data: result as unknown as Record<string, unknown>,
      lastEventId: result.reposterId,
      platform,
    };
  }

  private async checkKeywordTrigger(
    orgId: string,
    platform: string,
    config: Record<string, unknown>,
    lastEventId: string | null,
  ) {
    const checker =
      platform === Platform.TWITTER
        ? this.twitterAdapter.createKeywordChecker()
        : null;

    if (!checker) {
      return null;
    }

    const result = await checker({
      caseSensitive: (config.caseSensitive as boolean) || false,
      excludeKeywords: (config.excludeKeywords as string[]) || [],
      keywords: (config.keywords as string[]) || [],
      lastPostId: lastEventId,
      matchMode:
        (config.matchMode as 'contains' | 'exact' | 'regex') || 'contains',
      organizationId: orgId,
      platform: platform as 'twitter' | 'instagram',
    });

    if (!result) {
      return null;
    }
    return {
      data: result as unknown as Record<string, unknown>,
      lastEventId: result.postId,
      platform,
    };
  }

  private async checkCommentTrigger(
    workflow: Workflow,
    platform: string,
    config: Record<string, unknown>,
    lastEventId: string | null,
  ) {
    if (platform !== 'youtube') {
      return null;
    }

    const brandId =
      this.optionalString(config.brandId) ??
      this.optionalString(workflow.defaultRecurringBrandId);

    if (!brandId) {
      this.logger.warn(`${this.logContext} comment trigger missing brand`, {
        platform,
        workflowId: workflow.id,
      });
      return null;
    }

    const checker = this.youtubeAdapter.createCommentChecker();
    const contentIds = this.readStringArray(
      config.contentIds ?? config.videoIds ?? config.postIds,
    );

    const result = await checker({
      brandId,
      contentIds,
      excludeKeywords: this.readStringArray(config.excludeKeywords),
      keywords: this.readStringArray(config.keywords),
      lastCommentId: lastEventId,
      organizationId: workflow.organizationId,
      platform: 'youtube',
    });

    if (!result) {
      return null;
    }

    return {
      data: result as unknown as Record<string, unknown>,
      lastEventId: result.commentId,
      platform,
    };
  }

  private async checkEngagementTrigger(
    orgId: string,
    platform: string,
    config: Record<string, unknown>,
    lastEventId: string | null,
  ) {
    const checker =
      platform === Platform.TWITTER
        ? this.twitterAdapter.createEngagementChecker()
        : null;

    if (!checker) {
      return null;
    }

    const rawMetricType = (config.metricType as string) || 'likes';
    const mappedMetricType =
      rawMetricType === 'reposts'
        ? 'shares'
        : rawMetricType === 'replies'
          ? 'comments'
          : rawMetricType === 'engagement_rate'
            ? 'likes'
            : rawMetricType;
    const metricType: 'comments' | 'likes' | 'shares' | 'views' =
      mappedMetricType === 'likes' ||
      mappedMetricType === 'comments' ||
      mappedMetricType === 'shares' ||
      mappedMetricType === 'views'
        ? mappedMetricType
        : 'likes';

    const result = await checker({
      lastCheckedPostId: lastEventId,
      metricType,
      organizationId: orgId,
      platform: platform as 'twitter' | 'instagram',
      postIds: (config.postIds as string[]) || [],
      threshold: (config.threshold as number) || 100,
    });

    if (!result) {
      return null;
    }
    return {
      data: result as unknown as Record<string, unknown>,
      lastEventId: result.postId,
      platform,
    };
  }

  private lockKey(action: ReplyPollingAction, organizationId: string): string {
    return ['workflow-reply-polling', action, organizationId].join(':');
  }

  private skipped(
    action: ReplyPollingAction,
    organizationId: string,
    reason: string,
  ): ReplyPollingWorkflowResult {
    return {
      action,
      checked: 0,
      errors: 0,
      organizationId,
      reason,
      skipped: 1,
      status: 'skipped',
      triggered: 0,
    };
  }

  private readRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private optionalString(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }

  private readStringArray(value: unknown): string[] {
    return Array.isArray(value)
      ? value.filter(
          (item): item is string => typeof item === 'string' && item.length > 0,
        )
      : [];
  }

  private readBatchResults(value: unknown): Array<{ result?: unknown }> {
    const batch = this.readRecord(value);
    return Array.isArray(batch.results)
      ? (batch.results as Array<{ result?: unknown }>)
      : [];
  }

  private requiredString(value: unknown, field: string): string {
    if (typeof value !== 'string' || value.length === 0)
      throw new Error(`${field} is required`);
    return value;
  }
}
