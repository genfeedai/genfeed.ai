import { beforeEach, describe, expect, it, vi } from 'vitest';

const { resolveReview } = vi.hoisted(() => ({ resolveReview: vi.fn() }));

vi.mock('grammy', () => {
  const mockBot = {
    catch: vi.fn(),
    command: vi.fn(),
    on: vi.fn(),
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(undefined),
    use: vi.fn(),
  };
  return {
    Bot: vi.fn(function mockBotCtor() {
      return mockBot;
    }),
    InlineKeyboard: vi
      .fn()
      .mockImplementation(function mockInlineKeyboardCtor() {
        return {
          row: vi.fn().mockReturnThis(),
          text: vi.fn().mockReturnThis(),
        };
      }),
  };
});

// Overlay, not replace. A bare factory swaps out the *whole* module, so any
// export this spec's import graph reaches transitively disappears. Telegram's
// `ConfigService` now composes schemas from `@genfeedai/config`, whose barrel
// re-exports `schemas/stripe.schema.ts` → `@genfeedai/pricing` →
// `tier-entitlements`, which reads `SubscriptionTier` from here. Spreading the
// real module keeps every other export intact while still pinning `ParseMode`.
vi.mock('@genfeedai/contracts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/contracts')>()),
  ParseMode: { MARKDOWN: 'Markdown' },
}));

vi.mock('@genfeedai/integrations', async (importOriginal) => ({
  // The real base class: its lifecycle is what these managers run on.
  ...(await importOriginal<typeof import('@genfeedai/integrations')>()),
  BotWorkflowExecutionClient: class {},
  BotInternalApiClient: class {
    resolveAgentReportReview = resolveReview;
    fetchActiveIntegrations = vi.fn().mockResolvedValue([]);
    fetchIntegration = vi.fn().mockResolvedValue(null);
    fetchOrgWorkflows = vi.fn().mockResolvedValue([]);
    fetchWorkflow = vi.fn().mockResolvedValue(null);
  },
  IMAGE_MODELS: ['flux-pro', 'sdxl'],
  VIDEO_MODELS: ['kling', 'runway'],
  extractWorkflowInputs: vi.fn().mockReturnValue([]),
  extractWorkflowOutputsFromExecution: vi.fn().mockReturnValue([]),
}));

import { TelegramBotManager } from './telegram-bot-manager.service';

const mockConfigService = {
  API_KEY: 'test-key',
  API_URL: 'http://localhost:3010',
};

const mockHttpService = {
  get: vi.fn(),
  post: vi.fn(),
};

const mockRedisService = {
  subscribe: vi.fn().mockResolvedValue(undefined),
  unsubscribe: vi.fn().mockResolvedValue(undefined),
};

const mockLoggerService = {
  debug: vi.fn(),
  error: vi.fn(),
  log: vi.fn(),
  warn: vi.fn(),
};

function createManager(): TelegramBotManager {
  return new (
    TelegramBotManager as unknown as new (
      ...args: unknown[]
    ) => TelegramBotManager
  )(mockConfigService, mockHttpService, mockRedisService, mockLoggerService);
}

const mockIntegration = {
  botToken: 'test-token',
  config: { allowedUserIds: [] },
  createdAt: new Date(),
  id: 'int-1',
  orgId: 'org-1',
  platform: 'TELEGRAM' as const,
  status: 'ACTIVE' as const,
  updatedAt: new Date(),
};

describe('Telegram agent report reviews', () => {
  const token = 'a'.repeat(32);
  // Records what the Telegram user sees, so tests assert the whole outcome.
  function context(data: string) {
    const seen = { acknowledgements: 0, replies: [] as string[] };
    return {
      seen,
      answerCallbackQuery: async () => {
        seen.acknowledgements += 1;
      },
      callbackQuery: { data },
      chat: { id: -777 },
      from: { id: 42 },
      organizationId: 'untrusted-org',
      userId: 'untrusted-canonical-user',
      reply: async (text: string) => {
        seen.replies.push(text);
      },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resolveReview
      .mockReset()
      .mockResolvedValue({ success: true, message: 'Review recorded' });
  });

  async function handlers() {
    const instance = await createManager().createBotInstance({
      ...mockIntegration,
      config: { allowedUserIds: ['42'] },
    });
    const callback = vi
      .mocked(instance.bot.on)
      .mock.calls.find(([event]) => event === 'callback_query:data')?.[1] as (
      ctx: unknown,
    ) => Promise<void>;
    const authorize = vi.mocked(instance.bot.use).mock.calls[0][0] as (
      ctx: unknown,
      next: () => Promise<void>,
    ) => Promise<void>;
    return { callback, authorize };
  }

  it.each(['approve', 'reject'])(
    'binds %s to bot organization and actual Telegram actor/chat',
    async (decision) => {
      const { callback, authorize } = await handlers();
      const ctx = context(`agent-review:${token}:${decision}`);
      await authorize(ctx, () => callback(ctx));
      expect(resolveReview).toHaveBeenCalledWith({
        organizationId: 'org-1',
        remoteUserId: '42',
        channelId: '-777',
        token,
        decision,
      });
      expect(ctx.seen).toEqual({
        acknowledgements: 1,
        replies: ['Review recorded'],
      });
    },
  );

  it('keeps the bot allowlist guard in front of review resolution', async () => {
    const { callback, authorize } = await handlers();
    const ctx = {
      ...context(`agent-review:${token}:approve`),
      from: { id: 99 },
    };
    await authorize(ctx, () => callback(ctx));
    expect(resolveReview).not.toHaveBeenCalled();
    expect(ctx.seen.replies).toEqual([
      'You are not authorized to use this bot.',
    ]);
  });

  it('does not resolve callbacks without an authenticated actor', async () => {
    const { callback } = await handlers();
    const ctx = {
      ...context(`agent-review:${token}:approve`),
      from: undefined,
    };
    await callback(ctx);
    expect(resolveReview).not.toHaveBeenCalled();
    expect(ctx.seen).toEqual({
      acknowledgements: 1,
      replies: [expect.stringContaining('may have expired')],
    });
  });

  it('returns a generic error and acknowledges only once when review resolution fails', async () => {
    resolveReview.mockRejectedValue(
      new Error('secret-token/internal-membership-detail'),
    );
    const { callback } = await handlers();
    const ctx = context(`agent-review:${token}:reject`);
    await callback(ctx);
    expect(ctx.seen).toEqual({
      acknowledgements: 1,
      replies: [expect.stringContaining('may have expired')],
    });
    expect(ctx.seen.replies.join()).not.toContain('secret-token');
  });

  it.each([
    `agent-review:${token}:publish`,
    'agent-review:invalid:approve',
    `agent-review:${token}:approve:org-spoof`,
    `agent-review:${token}:approve\n`,
  ])('ignores malformed review callback %s', async (data) => {
    const { callback } = await handlers();
    const ctx = context(data);
    await callback(ctx);
    expect(resolveReview).not.toHaveBeenCalled();
    expect(ctx.seen.replies).toEqual([]);
  });

  it('preserves workflow cancellation callbacks', async () => {
    const { callback } = await handlers();
    const ctx = context('confirm:cancel');
    await callback(ctx);
    expect(resolveReview).not.toHaveBeenCalled();
    expect(ctx.seen.replies).toEqual([
      'Cancelled. Use /workflows to start again.',
    ]);
  });
});
