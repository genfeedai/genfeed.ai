import type { AgentReportAccessService } from '@api/services/agent-reports/agent-report-access.service';
import {
  type AgentReportReviewToken,
  agentReportTokenKey,
} from '@api/services/agent-reports/agent-report-binding';
import { AgentReportReviewService } from '@api/services/agent-reports/agent-report-review.service';
import type { BotAccountLinksService } from '@api/services/bot-account-links/bot-account-links.service';
import type { ResolvedBotAccountLink } from '@api/services/bot-account-links/interfaces/bot-account-link.interface';
import type { CacheService } from '@api/services/cache/cache.service';
import type { TurboRunReviewService } from '@api/services/turbo-run/turbo-run-review.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it } from 'vitest';

type ReviewDecision = {
  decision: 'approve' | 'reject';
  expected: Record<string, string>;
  itemIds: string[];
  organizationId: string;
  reviewerId: string;
  turboRunId: string;
};

const receipt: AgentReportReviewToken = {
  organizationId: 'org',
  integrationId: 'integration',
  platform: 'telegram',
  binding: {
    enabled: true,
    brandId: 'brand',
    userId: 'canonical-user',
    channelId: 'chat',
  },
  strategyId: 'strategy',
  turboRunId: 'turboRun',
  itemId: 'item',
  postId: 'post',
  postVersion: '2026-09-24T10:00:00.000Z',
};
const TOKEN = 'a'.repeat(32);
const reviewerLink: ResolvedBotAccountLink = {
  brandId: 'brand',
  linkId: 'link',
  organizationId: 'org',
  userId: 'canonical-user',
};
const linkKey = (platform: CredentialPlatform, remoteUserId: string): string =>
  `${platform}:${remoteUserId}`;
const REVIEWER_CHAT = linkKey(CredentialPlatform.TELEGRAM, 'remote');

/**
 * In-memory review-token cache, integration bindings, confirmed chat links,
 * reviewer access and review queue. `decisions` is what reached the review queue.
 */
function fixture() {
  const tokens = new Map<string, AgentReportReviewToken>([
    [agentReportTokenKey(TOKEN), receipt],
  ]);
  const integration = { bindings: [receipt.binding] };
  const reviewers = new Set(['canonical-user']);
  const links = new Map([[REVIEWER_CHAT, reviewerLink]]);
  const decisions: ReviewDecision[] = [];
  const post: {
    credential: { platform: string } | null;
    platform: string | null;
  } = { credential: null, platform: 'linkedin' };
  const cache = {
    get: async (key: string) => tokens.get(key) ?? null,
    getdel: async (key: string) => {
      const value = tokens.get(key) ?? null;
      tokens.delete(key);
      return value;
    },
  };
  const prisma = {
    agentStrategy: { findFirst: async () => ({ id: 'strategy' }) },
    post: { findFirst: async () => post },
    orgIntegration: {
      findFirst: async () => ({
        config: { agentReportBindings: integration.bindings },
      }),
    },
  };
  const access = {
    canReview: async (_organizationId: string, userId: string) =>
      reviewers.has(userId),
  };
  const accountLinks = {
    resolve: async (platform: CredentialPlatform, remoteUserId: string) =>
      links.get(linkKey(platform, remoteUserId)) ?? null,
  };
  const review = {
    approveItems: async (
      turboRunId: string,
      itemIds: string[],
      organizationId: string,
      reviewerId: string,
      _isDirectPublish: boolean,
      expected: Record<string, string>,
    ) => {
      decisions.push({
        decision: 'approve',
        expected,
        itemIds,
        organizationId,
        reviewerId,
        turboRunId,
      });
    },
    rejectItems: async (
      turboRunId: string,
      itemIds: string[],
      organizationId: string,
      _reason: string,
      reviewerId: string,
      expected: Record<string, string>,
    ) => {
      decisions.push({
        decision: 'reject',
        expected,
        itemIds,
        organizationId,
        reviewerId,
        turboRunId,
      });
    },
  };
  const service = new AgentReportReviewService(
    asPrismaService(prisma),
    cache as unknown as CacheService,
    access as unknown as AgentReportAccessService,
    review as unknown as TurboRunReviewService,
    accountLinks as unknown as BotAccountLinksService,
  );
  return {
    decisions,
    input: {
      organizationId: 'org',
      remoteUserId: 'remote',
      channelId: 'chat',
      token: TOKEN,
      decision: 'approve' as const,
    },
    integration,
    links,
    post,
    reviewers,
    service,
    isTokenUnused: () => tokens.has(agentReportTokenKey(TOKEN)),
  };
}

const boundDecision = (decision: 'approve' | 'reject'): ReviewDecision => ({
  decision,
  expected: { post: receipt.postVersion },
  itemIds: ['item'],
  organizationId: 'org',
  reviewerId: 'canonical-user',
  turboRunId: 'turboRun',
});

describe('bound agent report review', () => {
  it.each([
    ['its platform', { credential: null, platform: 'youtube' }],
    ['its channel', { credential: { platform: 'YOUTUBE' }, platform: null }],
  ])(
    'refuses a chat press on a draft that is YouTube by %s',
    async (_by, target) => {
      const f = fixture();
      Object.assign(f.post, target);

      for (const decision of ['approve', 'reject'] as const)
        await expect(
          f.service.resolve('telegram', { ...f.input, decision }),
        ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });

      expect(f.decisions).toEqual([]);
      expect(f.isTokenUnused()).toBe(true);
    },
  );

  it('uses canonical bound user and the original post version in normal review, consuming one token', async () => {
    const f = fixture();
    // A double tap: both callbacks read the token before either claims it.
    const [approve, reject] = await Promise.allSettled([
      f.service.resolve('telegram', f.input),
      f.service.resolve('telegram', { ...f.input, decision: 'reject' }),
    ]);
    expect(approve).toEqual({
      status: 'fulfilled',
      value: {
        message: 'Draft approved through the review queue.',
        success: true,
      },
    });
    expect(reject).toMatchObject({
      reason: expect.objectContaining({
        message: expect.stringContaining('already used'),
      }),
      status: 'rejected',
    });
    expect(f.decisions).toEqual([boundDecision('approve')]);
    expect(f.isTokenUnused()).toBe(false);
  });

  it.each([
    { organizationId: 'foreign' },
    { remoteUserId: 'intruder' },
    { channelId: 'foreign' },
  ])(
    'denies mismatched callback context %j before consuming token',
    async (change) => {
      const f = fixture();
      await expect(
        f.service.resolve('telegram', { ...f.input, ...change }),
      ).rejects.toThrow('unavailable');
      expect(f.isTokenUnused()).toBe(true);
      expect(f.decisions).toEqual([]);
    },
  );

  it('denies platform confusion and expired tokens', async () => {
    const f = fixture();
    await expect(f.service.resolve('discord', f.input)).rejects.toThrow(
      'unavailable',
    );
    await expect(
      f.service.resolve('telegram', { ...f.input, token: 'b'.repeat(32) }),
    ).rejects.toThrow('unavailable');
    expect(f.decisions).toEqual([]);
  });

  it('rechecks opt-in and membership at callback time', async () => {
    const f = fixture();
    f.integration.bindings = [];
    await expect(f.service.resolve('telegram', f.input)).rejects.toThrow(
      'unavailable',
    );
    f.integration.bindings = [receipt.binding];
    f.reviewers.clear();
    await expect(f.service.resolve('telegram', f.input)).rejects.toThrow(
      'unavailable',
    );
    expect(f.isTokenUnused()).toBe(true);
    expect(f.decisions).toEqual([]);
  });

  it('refuses a chat account that is no longer linked, and accepts the same button once it is linked again', async () => {
    const f = fixture();
    f.links.delete(REVIEWER_CHAT);
    await expect(f.service.resolve('telegram', f.input)).rejects.toThrow(
      'unavailable',
    );
    expect(f.isTokenUnused()).toBe(true);
    expect(f.decisions).toEqual([]);

    f.links.set(REVIEWER_CHAT, reviewerLink);
    await f.service.resolve('telegram', f.input);
    expect(f.decisions).toEqual([boundDecision('approve')]);
  });

  it.each([
    ['another person', { userId: 'other-admin' }],
    ['another workspace', { organizationId: 'foreign' }],
  ])(
    'refuses a chat account linked to %s before consuming token',
    async (_owner, change) => {
      const f = fixture();
      f.reviewers.add('other-admin');
      f.links.set(REVIEWER_CHAT, { ...reviewerLink, ...change });
      await expect(f.service.resolve('telegram', f.input)).rejects.toThrow(
        'unavailable',
      );
      expect(f.isTokenUnused()).toBe(true);
      expect(f.decisions).toEqual([]);
    },
  );

  it('gives a chat id typed into the integration settings no say in who reviews', async () => {
    const f = fixture();
    const typed = { ...receipt.binding, remoteUserId: 'typed' };
    f.integration.bindings = [typed];
    await expect(
      f.service.resolve('telegram', { ...f.input, remoteUserId: 'typed' }),
    ).rejects.toThrow('unavailable');
    await f.service.resolve('telegram', f.input);
    expect(f.decisions).toEqual([boundDecision('approve')]);
  });

  it('passes rejection through batch review without directly publishing', async () => {
    const f = fixture();
    await expect(
      f.service.resolve('telegram', { ...f.input, decision: 'reject' }),
    ).resolves.toEqual({ message: 'Draft rejected.', success: true });
    expect(f.decisions).toEqual([boundDecision('reject')]);
  });
});
