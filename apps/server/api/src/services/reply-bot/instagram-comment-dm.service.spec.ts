import type { InstagramCommentEvent } from '@api/collections/social-inbox/services/instagram-webhook.util';
import { InstagramCommentDmService } from '@api/services/reply-bot/instagram-comment-dm.service';
import {
  BotActivitySkipReason,
  BotActivityStatus,
  MemberRole,
  ReplyBotType,
} from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const runtime = vi.hoisted(() => ({ cloud: false }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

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
    userId: 'rule-owner',
    ...overrides,
  };
}

interface SetupOptions {
  assignedBrandIds?: string[];
  credentials?: unknown[];
  rateLimit?: { allowed: boolean; reason?: string };
  rules?: unknown[];
  sendError?: Error;
  claimError?: Error;
  statsError?: Error;
}

/**
 * In-memory fakes that keep their state, so the specs assert on what was
 * sent, claimed and recorded rather than on how collaborators were called.
 */
function setup(options: SetupOptions = {}) {
  const state = {
    activities: [] as Array<Record<string, unknown>>,
    claims: new Set<string>(),
    errors: [] as unknown[],
    incrementedRules: [] as string[],
    rateReleased: [] as string[],
    rateReserved: [] as string[],
    ruleLookups: [] as string[],
    sent: [] as Array<{
      brandId: string;
      commentId: string;
      credentialId: string;
      message: string;
      organizationId: string;
    }>,
  };
  let claimFailures = options.claimError ? 1 : 0;

  const service = new InstagramCommentDmService(
    {
      create: async (activity: Record<string, unknown>) => {
        state.activities.push(activity);
        return {};
      },
      patchPending: async () => false,
    } as never,
    {
      sendPrivateReply: async (
        organizationId: string,
        brandId: string,
        commentId: string,
        message: string,
        credentialId: string,
      ) => {
        if (options.sendError) {
          throw options.sendError;
        }
        state.sent.push({
          brandId,
          commentId,
          credentialId,
          message,
          organizationId,
        });
        return 'mid-1';
      },
    } as never,
    {
      error: (...args: unknown[]) => state.errors.push(args),
      log: () => undefined,
      warn: () => undefined,
    } as never,
    {
      credential: {
        findMany: async () => options.credentials ?? [CREDENTIAL],
      },
      member: {
        findFirst: async ({ where }: { where: { userId: string } }) =>
          where.userId === 'rule-owner'
            ? {
                brands: (options.assignedBrandIds ?? []).map((id) => ({ id })),
                role: { key: MemberRole.CREATOR },
              }
            : null,
      },
    } as never,
    {
      isProcessed: async (key: string) => state.claims.has(key),
      tryClaim: async (key: string) => {
        if (claimFailures > 0) {
          claimFailures -= 1;
          throw options.claimError;
        }
        if (state.claims.has(key)) {
          return false;
        }
        state.claims.add(key);
        return true;
      },
    } as never,
    { schedule: async () => undefined } as never,
    {
      releaseCooldown: async () => undefined,
      reserveCooldown: async () => ({ allowed: true }),
      releaseCapacity: async (
        _organizationId: string,
        reservationId: string,
      ) => {
        state.rateReleased.push(reservationId);
      },
      reserveCapacity: async (ruleId: string) => {
        const verdict = options.rateLimit ?? { allowed: true };
        if (verdict.allowed) {
          state.rateReserved.push(ruleId);
        }
        return { ...verdict, reservationId: `slot-of-${ruleId}` };
      },
    } as never,
    {
      findActiveCommentToDmRules: async (
        organizationId: string,
        brandId: string,
      ) => {
        state.ruleLookups.push(`${organizationId}/${brandId}`);
        return options.rules ?? [rule()];
      },
      incrementDmCounter: async (ruleId: string) => {
        if (options.statsError) {
          throw options.statsError;
        }
        state.incrementedRules.push(ruleId);
      },
    } as never,
  );

  return { service, state };
}

describe('InstagramCommentDmService', () => {
  beforeEach(() => {
    runtime.cloud = false;
  });

  it.each([
    ['is assigned the brand', ['brand-1'], 1],
    ['lost the brand', ['brand-2'], 0],
  ])(
    'hosted: sends only while the rule owner %s',
    async (_label, assignedBrandIds, sent) => {
      runtime.cloud = true;
      const { service, state } = setup({ assignedBrandIds });

      await expect(service.handleComments([EVENT])).resolves.toBe(sent);

      expect(state.sent).toHaveLength(sent);
      expect(state.activities[0]).toMatchObject({
        status: sent ? BotActivityStatus.COMPLETED : BotActivityStatus.FAILED,
      });
    },
  );

  it('sends one private reply for a matching comment and records it', async () => {
    const { service, state } = setup();

    await expect(service.handleComments([EVENT])).resolves.toBe(1);

    expect(state.sent).toEqual([
      {
        brandId: 'brand-1',
        commentId: 'c1',
        credentialId: 'cred-1',
        message: 'Hi ada! https://example.test/guide',
        organizationId: 'org-1',
      },
    ]);
    expect(state.activities).toHaveLength(1);
    expect(state.activities[0]).toMatchObject({
      botType: ReplyBotType.COMMENT_TO_DM,
      dmSent: true,
      organizationId: 'org-1',
      replyBotConfigId: 'rule-1',
      status: BotActivityStatus.COMPLETED,
      triggerTweetId: 'c1',
    });
    expect(state.rateReserved).toEqual(['rule-1']);
    expect(state.rateReleased).toEqual([]);
    expect(state.incrementedRules).toEqual(['rule-1']);
  });

  it('resolves the rules in the owning tenant only', async () => {
    const { service, state } = setup();

    await service.handleComments([EVENT]);

    expect(state.ruleLookups).toEqual(['org-1/brand-1']);
  });

  it('does not send for a replayed comment', async () => {
    const { service, state } = setup();

    await expect(service.handleComments([EVENT])).resolves.toBe(1);
    await expect(service.handleComments([EVENT])).resolves.toBe(0);

    expect(state.sent).toHaveLength(1);
    expect(state.activities).toHaveLength(1);
  });

  it('sends one DM per commenter per post', async () => {
    const { service, state } = setup();
    const again = { ...EVENT, commentId: 'c2' };

    await expect(service.handleComments([EVENT, again])).resolves.toBe(1);

    expect(state.sent.map((dm) => dm.commentId)).toEqual(['c1']);
    expect(state.activities[1]).toMatchObject({
      skipReason: BotActivitySkipReason.ALREADY_PROCESSED,
      status: BotActivityStatus.SKIPPED,
    });
  });

  it.each([
    ['no keyword', { ...EVENT, text: 'nice reel' }],
    ['an excluded keyword', { ...EVENT, text: 'link scam' }],
    ['a reply to another comment', { ...EVENT, parentId: 'c0' }],
    ['the account’s own comment', { ...EVENT, fromId: '1784' }],
  ])('ignores %s', async (_label, event) => {
    const { service, state } = setup();

    await expect(service.handleComments([event])).resolves.toBe(0);

    expect(state.sent).toEqual([]);
    expect([...state.claims]).toEqual([]);
    expect(state.activities).toEqual([]);
  });

  it('limits a rule to its configured posts', async () => {
    const other = setup({
      rules: [
        rule({ filters: { includeKeywords: ['link'], mediaIds: ['other'] } }),
      ],
    });
    await expect(other.service.handleComments([EVENT])).resolves.toBe(0);
    expect(other.state.sent).toEqual([]);

    const same = setup({
      rules: [
        rule({ filters: { includeKeywords: ['link'], mediaIds: ['m1'] } }),
      ],
    });
    await expect(same.service.handleComments([EVENT])).resolves.toBe(1);
  });

  it.each([
    ['another account', rule({ credentialId: 'cred-2' })],
    ['a disabled DM', rule({ dmConfig: { enabled: false, template: 'Hi' } })],
    [
      'an empty template',
      rule({ dmConfig: { enabled: true, template: '  ' } }),
    ],
  ])('skips a rule with %s', async (_label, candidate) => {
    const { service, state } = setup({ rules: [candidate] });

    await expect(service.handleComments([EVENT])).resolves.toBe(0);
    expect(state.sent).toEqual([]);
  });

  it('records a skipped activity and sends nothing when the bot is paused', async () => {
    const { service, state } = setup({
      rateLimit: { allowed: false, reason: 'Bot is paused' },
    });

    await expect(service.handleComments([EVENT])).resolves.toBe(0);

    expect(state.sent).toEqual([]);
    expect([...state.claims]).toEqual([]);
    expect(state.activities).toHaveLength(1);
    expect(state.activities[0]).toMatchObject({
      skipReason: BotActivitySkipReason.BOT_PAUSED,
      status: BotActivityStatus.SKIPPED,
    });
  });

  it('records a failed send, keeps the claim and does not throw', async () => {
    const { service, state } = setup({
      sendError: new Error('Meta rejected the private reply'),
    });

    await expect(service.handleComments([EVENT])).resolves.toBe(0);

    expect(state.activities).toHaveLength(1);
    expect(state.activities[0]).toMatchObject({
      errorMessage: 'Meta rejected the private reply',
      status: BotActivityStatus.FAILED,
    });
    expect(state.rateReleased).toEqual(['slot-of-rule-1']);
    expect(state.claims.has('comment:c1')).toBe(true);
  });

  it('keeps going when one comment throws', async () => {
    const { service, state } = setup({ claimError: new Error('db down') });
    const second = { ...EVENT, commentId: 'c2', fromId: 'u2' };

    await expect(service.handleComments([EVENT, second])).resolves.toBe(1);

    expect(state.sent.map((dm) => dm.commentId)).toEqual(['c2']);
    expect(state.errors).toHaveLength(1);
  });

  it('still reports the DM as sent when the statistics update fails', async () => {
    const { service, state } = setup({ statsError: new Error('stats down') });

    await expect(service.handleComments([EVENT])).resolves.toBe(1);

    expect(state.sent).toHaveLength(1);
    expect(state.rateReleased).toEqual([]);
    expect(state.errors).toHaveLength(1);
  });

  it('hands the reserved slot back when a claim is lost', async () => {
    const { service, state } = setup();

    await service.handleComments([EVENT]);
    await service.handleComments([EVENT]);

    expect(state.rateReserved).toEqual(['rule-1', 'rule-1']);
    expect(state.rateReleased).toEqual(['slot-of-rule-1']);
  });

  it('does nothing for an account no credential owns', async () => {
    const { service, state } = setup({ credentials: [] });

    await expect(service.handleComments([EVENT])).resolves.toBe(0);
    expect(state.ruleLookups).toEqual([]);
  });
});
