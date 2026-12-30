import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentXActionsToolHandler } from '@api/services/agent-orchestrator/tools/agent-x-actions-tool-handler.service';
import { Platform } from '@genfeedai/contracts';

import { createMockLogger } from '@libs/logger/logger.mock';
import { describe, expect, it, vi } from 'vitest';

describe('AgentXActionsToolHandler', () => {
  const ctx: ToolExecutionContext = {
    brandId: 'brand-1',
    organizationId: 'org-1',
    userId: 'user-1',
  };

  const createHandler = (creditsUtilsService?: unknown) => {
    const loggerService = createMockLogger();

    const twitterService = {
      getTweetById: vi.fn(),
      getUserTimelineByUsername: vi.fn(),
      resolveBrandUserAccessToken: vi.fn().mockResolvedValue('user-token'),
      searchRecentTweets: vi.fn(),
    };

    const credentialsService = {
      findOne: vi.fn(),
      // Multi-account resolution routes through `resolveBrandAccount`; the
      // double answers with whatever `findOne` is primed to return so the
      // existing cases keep describing one connected account.
      resolveBrandAccount: vi.fn((options: { credentialId?: string | null }) =>
        credentialsService.findOne(options),
      ),
    };

    const turboRunService = {
      createManualReviewTurboRun: vi.fn().mockResolvedValue({ id: 'batch-1' }),
    };

    const handler = new AgentXActionsToolHandler(
      loggerService,
      twitterService as never,
      credentialsService as never,
      turboRunService as never,
      undefined,
      creditsUtilsService as never,
    );

    return {
      turboRunService,
      credentialsService,
      handler,
      loggerService,
      twitterService,
    };
  };

  it('handles the X action tool names', () => {
    const { handler } = createHandler();
    expect(handler.handles('fetch_x_posts')).toBe(true);
    expect(handler.handles('fetch_x_account_activity')).toBe(true);
    expect(handler.handles('draft_x_quote')).toBe(true);
    expect(handler.handles('draft_x_repost')).toBe(true);
    expect(handler.handles('create_post')).toBe(false);
  });

  it('searches recent X posts', async () => {
    const { handler, twitterService } = createHandler();
    twitterService.searchRecentTweets.mockResolvedValue([
      {
        authorName: 'Genfeed',
        authorUsername: 'genfeed',
        createdAt: '2026-08-01T00:00:00.000Z',
        engagement: 12,
        id: '111',
        likes: 10,
        quotes: 0,
        replies: 1,
        retweets: 1,
        text: 'hello world',
      },
    ]);

    const result = await handler.execute(
      'fetch_x_posts',
      { limit: 5, query: 'genfeed' },
      ctx,
    );

    expect(result.success).toBe(true);
    expect(result.creditsUsed).toBe(1);
    expect(result.data?.count).toBe(1);
    expect(result.data?.posts).toEqual([
      expect.objectContaining({
        author: 'genfeed',
        id: '111',
        url: 'https://x.com/genfeed/status/111',
      }),
    ]);
    expect(twitterService.resolveBrandUserAccessToken).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      undefined,
    );
    expect(twitterService.searchRecentTweets).toHaveBeenCalledWith('genfeed', {
      accessToken: 'user-token',
      maxResults: 5,
      sortOrder: 'relevancy',
    });
  });

  it('searches with an explicit brandId when the session has no brand', async () => {
    const { handler, twitterService } = createHandler();
    twitterService.searchRecentTweets.mockResolvedValue([]);

    const result = await handler.execute(
      'fetch_x_posts',
      { brandId: 'brand-explicit', query: 'genfeed' },
      { ...ctx, brandId: undefined },
    );

    expect(result.success).toBe(true);
    expect(twitterService.resolveBrandUserAccessToken).toHaveBeenCalledWith(
      'org-1',
      'brand-explicit',
      undefined,
    );
  });

  it('asks for a brand and does not search when X has no brand scope', async () => {
    const { handler, twitterService } = createHandler();

    const result = await handler.execute(
      'fetch_x_posts',
      { query: 'genfeed' },
      { ...ctx, brandId: undefined },
    );

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/brandId/i);
    expect(twitterService.searchRecentTweets).not.toHaveBeenCalled();
  });

  it('reports X as disconnected when the brand has no user token', async () => {
    const { handler, twitterService } = createHandler();
    twitterService.resolveBrandUserAccessToken.mockResolvedValue(null);

    const result = await handler.execute(
      'fetch_x_posts',
      { query: 'genfeed' },
      ctx,
    );

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/not connected/i);
    expect(twitterService.searchRecentTweets).not.toHaveBeenCalled();
  });

  it('maps tier-limit failures on search instead of empty success', async () => {
    const { handler, twitterService } = createHandler();
    twitterService.searchRecentTweets.mockRejectedValue(
      new Error('403 Client Forbidden — access level'),
    );

    const result = await handler.execute('fetch_x_posts', { query: 'ai' }, ctx);

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/cannot do that yet/i);
  });

  it('maps fetch and timeline tier-limit failures instead of empty success', async () => {
    const { handler, twitterService } = createHandler();
    twitterService.getTweetById.mockRejectedValue({
      code: 453,
      message: 'You currently have access to a subset of X API V2 endpoints',
    });
    twitterService.getUserTimelineByUsername.mockRejectedValue({
      status: 403,
      data: { title: 'client-not-enrolled' },
    });

    const fetchResult = await handler.execute(
      'fetch_x_posts',
      { postIdOrUrl: '1234567890' },
      ctx,
    );
    const timelineResult = await handler.execute(
      'fetch_x_account_activity',
      { username: 'genfeed' },
      ctx,
    );

    expect(fetchResult).toMatchObject({
      creditsUsed: 0,
      success: false,
    });
    expect(fetchResult.error).toMatch(/cannot do that yet/i);
    expect(timelineResult.success).toBe(false);
    expect(timelineResult.error).toMatch(/cannot do that yet/i);
  });

  it('maps rate-limit and missing-credential failures as distinct classes', async () => {
    const { handler, twitterService } = createHandler();
    twitterService.searchRecentTweets.mockRejectedValue({
      code: 429,
      message: 'Rate limit exceeded',
      rateLimit: { reset: Date.parse('2026-08-18T00:53:20.000Z') / 1000 },
    });

    const rateLimited = await handler.execute(
      'fetch_x_posts',
      { query: 'ai' },
      ctx,
    );
    expect(rateLimited.success).toBe(false);
    expect(rateLimited.error).toMatch(
      /try again after 2026-08-18T00:53:20.000Z/i,
    );

    twitterService.getTweetById.mockRejectedValue(
      new Error('401 Unauthorized — token expired'),
    );
    const missingCredential = await handler.execute(
      'fetch_x_posts',
      { postIdOrUrl: '1234567890' },
      ctx,
    );
    expect(missingCredential.success).toBe(false);
    expect(missingCredential.error).toMatch(/not connected/i);
  });

  it('fetches a post by URL', async () => {
    const { handler, twitterService } = createHandler();
    twitterService.getTweetById.mockResolvedValue({
      authorUsername: 'someone',
      id: '99999',
      likeCount: 3,
      replyCount: 1,
      retweetCount: 2,
      text: 'quoted',
      url: 'https://x.com/someone/status/99999',
    });

    const result = await handler.execute(
      'fetch_x_posts',
      { postIdOrUrl: 'https://x.com/someone/status/99999?s=20' },
      ctx,
    );

    expect(result.success).toBe(true);
    expect(twitterService.getTweetById).toHaveBeenCalledWith('99999', {
      brandId: 'brand-1',
      organizationId: 'org-1',
    });
    expect(result.data?.id).toBe('99999');
  });

  it('rejects fetch_x_posts unless exactly one of postIdOrUrl or query is given', async () => {
    const { handler, twitterService } = createHandler();

    const neither = await handler.execute('fetch_x_posts', {}, ctx);
    const both = await handler.execute(
      'fetch_x_posts',
      { postIdOrUrl: '1234567890', query: 'genfeed' },
      ctx,
    );

    for (const result of [neither, both]) {
      expect(result).toMatchObject({
        creditsUsed: 0,
        error: 'Pass exactly one of postIdOrUrl or query',
        success: false,
      });
    }
    expect(twitterService.getTweetById).not.toHaveBeenCalled();
    expect(twitterService.searchRecentTweets).not.toHaveBeenCalled();
  });

  it('fetches one post for a call that carries a brand', async () => {
    const { handler, twitterService } = createHandler();

    await handler.execute(
      'fetch_x_posts',
      { brandId: 'brand-explicit', postIdOrUrl: '1234567890' },
      ctx,
    );

    expect(twitterService.getTweetById).toHaveBeenCalled();
  });

  it('rejects search-only fields when fetching one post', async () => {
    const { handler, twitterService } = createHandler();

    const result = await handler.execute(
      'fetch_x_posts',
      { limit: 5, postIdOrUrl: '1234567890', sortOrder: 'recency' },
      ctx,
    );

    expect(result).toMatchObject({
      creditsUsed: 0,
      error: 'limit, sortOrder apply only to a query search',
      success: false,
    });
    expect(twitterService.getTweetById).not.toHaveBeenCalled();
  });

  it('routes fetch_x_posts to search when only query is given and to fetch when only postIdOrUrl is given', async () => {
    const { handler, twitterService } = createHandler();
    twitterService.searchRecentTweets.mockResolvedValue([]);
    twitterService.getTweetById.mockResolvedValue({
      authorUsername: 'someone',
      id: '99999',
      text: 'quoted',
    });

    await handler.execute('fetch_x_posts', { query: 'genfeed' }, ctx);
    expect(twitterService.searchRecentTweets).toHaveBeenCalledTimes(1);
    expect(twitterService.getTweetById).not.toHaveBeenCalled();

    await handler.execute('fetch_x_posts', { postIdOrUrl: '99999' }, ctx);
    expect(twitterService.getTweetById).toHaveBeenCalledTimes(1);
    expect(twitterService.searchRecentTweets).toHaveBeenCalledTimes(1);
  });

  it('rejects unparseable post ids', async () => {
    const { handler } = createHandler();
    const result = await handler.execute(
      'fetch_x_posts',
      { postIdOrUrl: 'not-a-tweet' },
      ctx,
    );
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/does not look like an X post/i);
  });

  it('refuses a read before calling X when the organization cannot pay for it', async () => {
    const creditsUtilsService = {
      checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(false),
      deductCreditsFromOrganization: vi.fn(),
    };
    const { handler, twitterService } = createHandler(creditsUtilsService);

    const results = await Promise.all([
      handler.execute('fetch_x_account_activity', { username: 'genfeed' }, ctx),
      handler.execute('fetch_x_posts', { query: 'ai' }, ctx),
      handler.execute('fetch_x_posts', { postIdOrUrl: '1234567890' }, ctx),
    ]);

    for (const result of results) {
      expect(result).toMatchObject({ creditsUsed: 0, success: false });
      expect(result.error).toMatch(/not enough credits/i);
    }
    expect(twitterService.getUserTimelineByUsername).not.toHaveBeenCalled();
    expect(twitterService.searchRecentTweets).not.toHaveBeenCalled();
    expect(twitterService.getTweetById).not.toHaveBeenCalled();
    expect(
      creditsUtilsService.deductCreditsFromOrganization,
    ).not.toHaveBeenCalled();
  });

  it('logs a billing refusal after the read as a warning', async () => {
    const refusal = new BusinessLogicException(
      'Your free trial has ended. Buy credits or choose a plan to keep creating.',
      {},
      'INSUFFICIENT_CREDITS',
    );
    const creditsUtilsService = {
      checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(true),
      deductCreditsFromOrganization: vi.fn().mockRejectedValue(refusal),
    };
    const { handler, loggerService, twitterService } =
      createHandler(creditsUtilsService);
    twitterService.getUserTimelineByUsername.mockResolvedValue([]);

    const result = await handler.execute(
      'fetch_x_account_activity',
      { username: 'genfeed' },
      ctx,
    );

    expect(result).toMatchObject({ creditsUsed: 0, success: false });
    expect(loggerService.warn).toHaveBeenCalledTimes(1);
    expect(loggerService.error).not.toHaveBeenCalled();
  });

  it('logs expected X refusals as warnings and unexpected failures as errors', async () => {
    const { handler, loggerService, twitterService } = createHandler();
    twitterService.getUserTimelineByUsername.mockRejectedValueOnce({
      code: 429,
      message: 'Rate limit exceeded',
    });

    const rateLimited = await handler.execute(
      'fetch_x_account_activity',
      { username: 'genfeed' },
      ctx,
    );

    expect(rateLimited.success).toBe(false);
    expect(loggerService.warn).toHaveBeenCalledTimes(1);
    expect(loggerService.error).not.toHaveBeenCalled();

    twitterService.getUserTimelineByUsername.mockRejectedValueOnce(
      new Error('socket hang up'),
    );
    const unexpected = await handler.execute(
      'fetch_x_account_activity',
      { username: 'genfeed' },
      ctx,
    );

    expect(unexpected).toMatchObject({
      error: 'socket hang up',
      success: false,
    });
    expect(loggerService.error).toHaveBeenCalledTimes(1);
  });

  it('keeps an out-of-credits X account an error so the recharge alert still fires', async () => {
    const { handler, loggerService, twitterService } = createHandler();
    twitterService.getUserTimelineByUsername.mockRejectedValue({
      data: { title: 'CreditsDepleted' },
      message: 'Request failed with code 402',
      status: 402,
    });

    const result = await handler.execute(
      'fetch_x_account_activity',
      { username: 'genfeed' },
      ctx,
    );

    expect(result.success).toBe(false);
    expect(loggerService.error).toHaveBeenCalledTimes(1);
    expect(loggerService.warn).not.toHaveBeenCalled();
  });

  it('returns a tool error when the brand token lookup throws', async () => {
    const { handler, credentialsService, loggerService, twitterService } =
      createHandler();
    credentialsService.findOne.mockResolvedValue({ username: 'genfeed' });
    twitterService.resolveBrandUserAccessToken.mockRejectedValue(
      new Error('401 Unauthorized — token expired'),
    );

    const result = await handler.execute('fetch_x_account_activity', {}, ctx);

    expect(result).toMatchObject({ creditsUsed: 0, success: false });
    expect(result.error).toMatch(/not connected/i);
    expect(twitterService.getUserTimelineByUsername).not.toHaveBeenCalled();
    expect(loggerService.error).not.toHaveBeenCalled();
  });

  it('lists activity for an explicit username', async () => {
    const { handler, twitterService } = createHandler();
    twitterService.getUserTimelineByUsername.mockResolvedValue([
      {
        authorUsername: 'genfeed',
        createdAt: new Date('2026-08-01T00:00:00.000Z'),
        id: '1',
        isRetweet: false,
        metrics: { comments: 0, likes: 2, shares: 1 },
        text: 'post',
      },
    ]);

    const result = await handler.execute(
      'fetch_x_account_activity',
      { limit: 10, username: '@genfeed' },
      ctx,
    );

    expect(result.success).toBe(true);
    expect(result.data?.username).toBe('genfeed');
    expect(result.data?.count).toBe(1);
  });

  it('drafts a quote for review', async () => {
    const { turboRunService, handler } = createHandler();

    const result = await handler.execute(
      'draft_x_quote',
      {
        quoteContent: 'Great take',
        targetAuthor: 'someone',
        targetPostIdOrUrl: '1234567890',
      },
      ctx,
    );

    expect(result.success).toBe(true);
    expect(result.requiresConfirmation).toBe(true);
    expect(turboRunService.createManualReviewTurboRun).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        items: [
          expect.objectContaining({
            engagementAction: 'quote',
            platform: Platform.TWITTER,
            targetAuthor: 'someone',
            targetPostId: '1234567890',
            type: 'engagement',
          }),
        ],
      }),
      ctx.userId,
      ctx.organizationId,
    );
  });

  it('drafts a repost for review', async () => {
    const { turboRunService, handler } = createHandler();

    const result = await handler.execute(
      'draft_x_repost',
      { targetPostIdOrUrl: 'https://x.com/a/status/55555' },
      ctx,
    );

    expect(result.success).toBe(true);
    expect(result.data?.action).toBe('repost');
    expect(turboRunService.createManualReviewTurboRun).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            engagementAction: 'repost',
            platform: Platform.TWITTER,
            targetPostId: '55555',
            type: 'engagement',
          }),
        ],
      }),
      ctx.userId,
      ctx.organizationId,
    );
  });

  it('returns the add-item error instead of a silent success', async () => {
    const { turboRunService, handler } = createHandler();
    turboRunService.createManualReviewTurboRun.mockRejectedValue(
      new Error('add item failed'),
    );

    const result = await handler.execute(
      'draft_x_quote',
      {
        quoteContent: 'Great take',
        targetPostIdOrUrl: '1234567890',
      },
      ctx,
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe('add item failed');
  });
});
