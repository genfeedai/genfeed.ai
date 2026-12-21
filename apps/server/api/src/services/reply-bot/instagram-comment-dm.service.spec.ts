import type { InstagramCommentEvent } from '@api/collections/social-inbox/services/instagram-webhook.util';
import { InstagramCommentDmService } from '@api/services/reply-bot/instagram-comment-dm.service';
import {
  BotActivitySkipReason,
  BotActivityStatus,
  ReplyBotType,
} from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const CREDENTIAL = {
  brandId: 'brand-1',
  id: 'cred-1',
  organizationId: 'org-1',
  userId: 'user-1',
};

const EVENT: InstagramCommentEvent = {
  accountId: '1784',
  commentId: 'c1',
  fromId: 'u1',
  fromUsername: 'ada',
  mediaId: 'm1',
  text: 'LINK please',
};

function rule(overrides: Record<string, unknown> = {}) {
  return {
    credentialId: 'cred-1',
    dmConfig: {
      ctaLink: 'https://example.test/guide',
      enabled: true,
      template: 'Hi {username}! {link}',
    },
    filters: { excludeKeywords: ['scam'], includeKeywords: ['link'] },
    id: 'rule-1',
    ...overrides,
  };
}

function setup(options: { claims?: boolean[]; rules?: unknown[] } = {}) {
  const claims = [...(options.claims ?? [true, true])];
  const botActivitiesService = { create: vi.fn(async () => ({})) };
  const instagramService = { sendPrivateReply: vi.fn(async () => 'mid-1') };
  const prisma = {
    credential: { findMany: vi.fn(async () => [CREDENTIAL]) },
  };
  const processedTweetsService = {
    tryClaim: vi.fn(async () => claims.shift() ?? true),
  };
  const rateLimitService = {
    checkRateLimit: vi.fn(async () => ({ allowed: true })),
    incrementCounter: vi.fn(),
  };
  const replyBotConfigsService = {
    findActiveCommentToDmRules: vi.fn(async () => options.rules ?? [rule()]),
    incrementDmCounter: vi.fn(async () => undefined),
  };
  const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };

  const service = new InstagramCommentDmService(
    botActivitiesService as never,
    instagramService as never,
    logger as never,
    prisma as never,
    processedTweetsService as never,
    rateLimitService as never,
    replyBotConfigsService as never,
  );

  return {
    botActivitiesService,
    instagramService,
    logger,
    processedTweetsService,
    rateLimitService,
    replyBotConfigsService,
    service,
  };
}

describe('InstagramCommentDmService', () => {
  let ctx: ReturnType<typeof setup>;

  beforeEach(() => {
    ctx = setup();
  });

  it('sends one private reply for a matching comment and records it', async () => {
    await expect(ctx.service.handleComments([EVENT])).resolves.toBe(1);

    expect(ctx.instagramService.sendPrivateReply).toHaveBeenCalledTimes(1);
    expect(ctx.instagramService.sendPrivateReply).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      'c1',
      'Hi ada! https://example.test/guide',
      'cred-1',
    );
    expect(ctx.botActivitiesService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        botType: ReplyBotType.COMMENT_TO_DM,
        dmSent: true,
        organizationId: 'org-1',
        replyBotConfigId: 'rule-1',
        status: BotActivityStatus.COMPLETED,
        triggerTweetId: 'c1',
      }),
    );
    expect(ctx.rateLimitService.incrementCounter).toHaveBeenCalledWith(
      'rule-1',
    );
    expect(ctx.replyBotConfigsService.incrementDmCounter).toHaveBeenCalledWith(
      'rule-1',
      'org-1',
    );
  });

  it('resolves the rules in the owning tenant only', async () => {
    await ctx.service.handleComments([EVENT]);

    expect(
      ctx.replyBotConfigsService.findActiveCommentToDmRules,
    ).toHaveBeenCalledWith('org-1', 'brand-1');
  });

  it('does not send for a replayed comment', async () => {
    ctx = setup({ claims: [false] });

    await expect(ctx.service.handleComments([EVENT])).resolves.toBe(0);

    expect(ctx.instagramService.sendPrivateReply).not.toHaveBeenCalled();
    expect(ctx.botActivitiesService.create).not.toHaveBeenCalled();
  });

  it('sends one DM per commenter per post', async () => {
    ctx = setup({ claims: [true, false] });

    await expect(ctx.service.handleComments([EVENT])).resolves.toBe(0);

    expect(ctx.instagramService.sendPrivateReply).not.toHaveBeenCalled();
    expect(ctx.botActivitiesService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        skipReason: BotActivitySkipReason.ALREADY_PROCESSED,
        status: BotActivityStatus.SKIPPED,
      }),
    );
  });

  it.each([
    ['no keyword', { ...EVENT, text: 'nice reel' }],
    ['an excluded keyword', { ...EVENT, text: 'link scam' }],
    ['a reply to another comment', { ...EVENT, parentId: 'c0' }],
    ['the account’s own comment', { ...EVENT, fromId: '1784' }],
  ])('ignores %s', async (_label, event) => {
    await expect(ctx.service.handleComments([event])).resolves.toBe(0);

    expect(ctx.instagramService.sendPrivateReply).not.toHaveBeenCalled();
    expect(ctx.processedTweetsService.tryClaim).not.toHaveBeenCalled();
  });

  it('limits a rule to its configured posts', async () => {
    ctx = setup({
      rules: [
        rule({ filters: { includeKeywords: ['link'], mediaIds: ['other'] } }),
      ],
    });

    await expect(ctx.service.handleComments([EVENT])).resolves.toBe(0);
    expect(ctx.instagramService.sendPrivateReply).not.toHaveBeenCalled();

    ctx = setup({
      rules: [
        rule({ filters: { includeKeywords: ['link'], mediaIds: ['m1'] } }),
      ],
    });

    await expect(ctx.service.handleComments([EVENT])).resolves.toBe(1);
  });

  it.each([
    ['another account', rule({ credentialId: 'cred-2' })],
    ['a disabled DM', rule({ dmConfig: { enabled: false, template: 'Hi' } })],
    [
      'an empty template',
      rule({ dmConfig: { enabled: true, template: '  ' } }),
    ],
  ])('skips a rule with %s', async (_label, candidate) => {
    ctx = setup({ rules: [candidate] });

    await expect(ctx.service.handleComments([EVENT])).resolves.toBe(0);
    expect(ctx.instagramService.sendPrivateReply).not.toHaveBeenCalled();
  });

  it('records a skipped activity and sends nothing when rate limited', async () => {
    ctx.rateLimitService.checkRateLimit.mockResolvedValueOnce({
      allowed: false,
      reason: 'Hourly limit reached',
    } as never);

    await expect(ctx.service.handleComments([EVENT])).resolves.toBe(0);

    expect(ctx.instagramService.sendPrivateReply).not.toHaveBeenCalled();
    expect(ctx.processedTweetsService.tryClaim).not.toHaveBeenCalled();
    expect(ctx.botActivitiesService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        skipReason: BotActivitySkipReason.RATE_LIMITED,
        status: BotActivityStatus.SKIPPED,
      }),
    );
  });

  it('records a failed send, keeps the claim and does not throw', async () => {
    ctx.instagramService.sendPrivateReply.mockRejectedValueOnce(
      new Error('Meta rejected the private reply'),
    );

    await expect(ctx.service.handleComments([EVENT])).resolves.toBe(0);

    expect(ctx.botActivitiesService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        errorMessage: 'Meta rejected the private reply',
        status: BotActivityStatus.FAILED,
      }),
    );
    expect(ctx.rateLimitService.incrementCounter).not.toHaveBeenCalled();
  });

  it('keeps going when one comment throws', async () => {
    ctx.processedTweetsService.tryClaim.mockRejectedValueOnce(
      new Error('db down'),
    );
    const second = { ...EVENT, commentId: 'c2', fromId: 'u2' };

    await expect(ctx.service.handleComments([EVENT, second])).resolves.toBe(1);
    expect(ctx.logger.error).toHaveBeenCalledTimes(1);
  });

  it('does nothing for an account no credential owns', async () => {
    // biome-ignore lint/suspicious/noExplicitAny: test double
    (ctx.service as any).prisma.credential.findMany.mockResolvedValueOnce([]);

    await expect(ctx.service.handleComments([EVENT])).resolves.toBe(0);
    expect(
      ctx.replyBotConfigsService.findActiveCommentToDmRules,
    ).not.toHaveBeenCalled();
  });
});
