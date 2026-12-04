import type { Platform } from '@genfeedai/contracts';
import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import type {
  IReplyTarget,
  IReplyTargetAddResult,
  IReplyTargetSuggestion,
} from '@genfeedai/contracts/interfaces';
import { ReplyBotConfig } from '@genfeedai/models/automation/reply-bot-config.model';
import {
  BaseService,
  type JsonApiResponseDocument,
} from '@services/core/base.service';

export class ReplyBotConfigsService extends BaseService<ReplyBotConfig> {
  constructor(token: string) {
    super(API_ENDPOINTS.REPLY_BOT_CONFIGS, token, ReplyBotConfig);
  }

  public static getInstance(token: string): ReplyBotConfigsService {
    return BaseService.getDataServiceInstance(ReplyBotConfigsService, token);
  }

  /**
   * Get all reply bot configs for an organization
   */
  async findAllByOrganization(
    organizationId: string,
    brandId?: string,
  ): Promise<ReplyBotConfig[]> {
    return this.findAllPages({
      ...(brandId ? { brandId } : {}),
      organizationId,
    });
  }

  /**
   * Get active reply bot configs
   */
  async findActive(
    organizationId: string,
    brandId?: string,
  ): Promise<ReplyBotConfig[]> {
    return this.findAllPages({
      ...(brandId ? { brandId } : {}),
      isActive: true,
      organizationId,
    });
  }

  /**
   * Test reply generation (dry run)
   */
  async testReplyGeneration(
    id: string,
    content: string,
    author: string,
  ): Promise<{ replyText: string; dmText?: string }> {
    const response = await this.instance.post<{
      replyText: string;
      dmText?: string;
    }>(`/${id}/test`, { author, content });
    return response.data;
  }

  /**
   * X accounts in the brand's niche worth replying to for warm-up. Read only.
   */
  async discoverWarmupTargets(params: {
    brandId: string;
    maxResults?: number;
    query: string;
  }): Promise<IReplyTargetSuggestion[]> {
    const response = await this.instance.post<IReplyTargetSuggestion[]>(
      'warmup/discover-targets',
      params,
    );
    return response.data;
  }

  /**
   * Monitor an X account for warm-up reply drafts.
   */
  async addWarmupTarget(params: {
    brandId: string;
    username: string;
  }): Promise<IReplyTargetAddResult> {
    const response = await this.instance.post<IReplyTargetAddResult>(
      'warmup/targets',
      params,
    );
    return response.data;
  }

  /**
   * The X accounts the brand's warm-up monitor follows.
   */
  async listWarmupTargets(
    brandId: string,
    signal?: AbortSignal,
  ): Promise<IReplyTarget[]> {
    const response = await this.instance.get<IReplyTarget[]>('warmup/targets', {
      params: { brandId },
      signal,
    });
    return response.data;
  }

  /**
   * Stop monitoring an X account for warm-up. Queued drafts stay.
   */
  async removeWarmupTarget(params: {
    brandId: string;
    monitoredAccountId: string;
  }): Promise<void> {
    await this.instance.delete(
      `warmup/targets/${encodeURIComponent(params.monitoredAccountId)}`,
      { params: { brandId: params.brandId } },
    );
  }

  /**
   * Manually trigger polling for the organization
   */
  async triggerPolling(credentialId: string): Promise<{ jobId: string }> {
    const response = await this.instance.post<{ jobId: string }>(
      'trigger-polling',
      { credentialId },
    );
    return response.data;
  }

  /**
   * Enable/upsert X author-reply comment_responder for a brand.
   */
  async ensureAuthorResponder(params: {
    brandId: string;
    credentialId?: string;
    isActive?: boolean;
    platform?: Platform.TWITTER | Platform.YOUTUBE;
  }): Promise<{
    botConfigId: string;
    created: boolean;
    isActive: boolean;
    maxAgeHours: number;
    platform: string;
    xActivity?: {
      message: string;
      mode: 'live' | 'skipped';
    };
  }> {
    const response = await this.instance.post<{
      botConfigId: string;
      created: boolean;
      isActive: boolean;
      maxAgeHours: number;
      platform: string;
      xActivity?: {
        message: string;
        mode: 'live' | 'skipped';
      };
    }>('author-reply/ensure', params);
    return response.data;
  }

  /**
   * Comments on brand posts that still need a reply (X or YouTube).
   */
  async getAuthorReplyInbox(params: {
    brandId: string;
    hours?: number;
    platform?: Platform.TWITTER | Platform.YOUTUBE;
  }): Promise<{
    hours: number;
    items: Array<{
      authorDisplayName?: string;
      authorId: string;
      authorUsername: string;
      commentId: string;
      commentText: string;
      commentUrl?: string;
      createdAt: string;
      intent: 'thanks' | 'question' | 'troll' | 'spam' | 'default';
      intentLabel: string;
      parentPostId: string;
      parentPostPreview?: string;
      parentPostUrl?: string;
      shouldSkipAuto: boolean;
    }>;
    platform: string;
    username?: string;
  }> {
    const response = await this.instance.get('author-reply/inbox', {
      params,
    });
    return response.data;
  }

  async draftAuthorReply(params: {
    brandId: string;
    commentAuthor: string;
    commentId: string;
    commentText: string;
    intent?: 'thanks' | 'question' | 'troll' | 'spam' | 'default';
    parentPostPreview?: string;
    platform?: Platform.TWITTER | Platform.YOUTUBE;
  }): Promise<{
    commentId: string;
    draft: string;
    harnessApplied: boolean;
    intent: string;
    intentLabel: string;
    notice?: string;
  }> {
    const response = await this.instance.post('author-reply/draft', params);
    return response.data;
  }

  async sendAuthorReply(params: {
    brandId: string;
    commentAuthor: string;
    commentAuthorId?: string;
    commentId: string;
    commentText: string;
    intent?: 'thanks' | 'question' | 'troll' | 'spam' | 'default';
    parentPostId: string;
    parentPostPreview?: string;
    platform?: Platform.TWITTER | Platform.YOUTUBE;
    replyText?: string;
  }): Promise<{
    commentId: string;
    contentId?: string;
    contentUrl?: string;
    error?: string;
    intent?: string;
    replyText: string;
    success: boolean;
  }> {
    const response = await this.instance.post('author-reply/send', params);
    return response.data;
  }

  /**
   * Schedule 24h delayed post-watch series (X publish + YouTube publish hooks).
   */
  async schedulePostWatch(params: {
    brandId: string;
    platform?: Platform.TWITTER | Platform.YOUTUBE;
    postId: string;
    postPreview?: string;
  }): Promise<{ scheduled: number }> {
    const response = await this.instance.post<{ scheduled: number }>(
      'author-reply/schedule-post-watch',
      params,
    );
    return response.data;
  }

  /**
   * Get queue status for monitoring
   */
  async getQueueStatus(): Promise<{
    waiting: number;
    active: number;
    completed: number;
    failed: number;
  }> {
    const response = await this.instance.get<{
      waiting: number;
      active: number;
      completed: number;
      failed: number;
    }>('queue-status');
    return response.data;
  }

  /**
   * Add a monitored account to the config
   */
  async addMonitoredAccount(
    configId: string,
    accountId: string,
  ): Promise<ReplyBotConfig> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${configId}/monitored-accounts`,
      { accountId },
    );
    return new ReplyBotConfig(this.extractResource(response.data));
  }

  /**
   * Remove a monitored account from the config
   */
  async removeMonitoredAccount(
    configId: string,
    accountId: string,
  ): Promise<ReplyBotConfig> {
    const response = await this.instance.delete<JsonApiResponseDocument>(
      `/${configId}/monitored-accounts/${accountId}`,
    );
    return new ReplyBotConfig(this.extractResource(response.data));
  }
}
