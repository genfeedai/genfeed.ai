import { beforeEach, describe, expect, it, vi } from 'vitest';

const { resolveReview } = vi.hoisted(() => ({ resolveReview: vi.fn() }));

vi.mock('discord.js', () => {
  const mockClient = {
    channels: { fetch: vi.fn() },
    destroy: vi.fn().mockResolvedValue(undefined),
    login: vi.fn().mockResolvedValue('token'),
    on: vi.fn(),
    once: vi.fn(),
  };
  // The service invokes each of these builders with `new`. A `vi.fn()` spy
  // called with `new` runs its implementation through `Reflect.construct`, and
  // arrow functions are not constructible — so every implementation has to be a
  // real function. Declarations, not expressions: Biome's `useArrowFunction`
  // autofix rewrites function *expressions* straight back to arrows.
  function ActionRowBuilderImpl() {
    return { addComponents: vi.fn().mockReturnThis() };
  }
  function ButtonBuilderImpl() {
    return {
      setCustomId: vi.fn().mockReturnThis(),
      setLabel: vi.fn().mockReturnThis(),
      setStyle: vi.fn().mockReturnThis(),
    };
  }
  function ClientImpl() {
    return mockClient;
  }
  function RestImpl() {
    return {
      put: vi.fn().mockResolvedValue(undefined),
      setToken: vi.fn().mockReturnThis(),
    };
  }
  function SlashCommandBuilderImpl() {
    return {
      setDescription: vi.fn().mockReturnThis(),
      setName: vi.fn().mockReturnThis(),
      toJSON: vi.fn().mockReturnValue({}),
    };
  }

  return {
    ActionRowBuilder: vi.fn(ActionRowBuilderImpl),
    // A bare factory replaces the whole module, so every export the service
    // imports must be present or the import throws. The manager uses this one
    // in an `instanceof` check when resolving a send-to-channel target.
    BaseGuildTextChannel: class BaseGuildTextChannel {},
    ButtonBuilder: vi.fn(ButtonBuilderImpl),
    ButtonStyle: { Danger: 4, Primary: 1, Secondary: 2, Success: 3 },
    Client: vi.fn(ClientImpl),
    Events: { ClientReady: 'ready' },
    GatewayIntentBits: {
      DirectMessages: 8,
      GuildMessages: 2,
      Guilds: 1,
      MessageContent: 4,
    },
    REST: vi.fn(RestImpl),
    Routes: { applicationCommands: vi.fn().mockReturnValue('/commands') },
    SlashCommandBuilder: vi.fn(SlashCommandBuilderImpl),
  };
});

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

import { DiscordBotManager } from './discord-bot-manager.service';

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

function createManager(): DiscordBotManager {
  return new (
    DiscordBotManager as unknown as new (
      ...args: unknown[]
    ) => DiscordBotManager
  )(mockConfigService, mockHttpService, mockRedisService, mockLoggerService);
}

const mockIntegration = {
  botToken: 'test-token',
  config: { allowedUserIds: [] },
  createdAt: new Date(),
  id: 'int-1',
  orgId: 'org-1',
  platform: 'DISCORD' as const,
  status: 'ACTIVE' as const,
  updatedAt: new Date(),
};

describe('Discord agent report reviews', () => {
  const token = 'b'.repeat(32);
  // Records every answer Discord would show, in order.
  function interaction(customId: string) {
    const answers: [method: string, payload: unknown][] = [];
    const record = (method: string) => async (payload: unknown) => {
      answers.push([method, payload]);
    };
    return {
      answers,
      customId,
      channelId: 'channel-42',
      user: { id: 'remote-42' },
      organizationId: 'untrusted-org',
      userId: 'untrusted-canonical-user',
      isButton: () => true,
      isChatInputCommand: () => false,
      isRepliable: () => true,
      deferReply: record('deferReply'),
      editReply: record('editReply'),
      reply: record('reply'),
      update: record('update'),
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resolveReview
      .mockReset()
      .mockResolvedValue({ success: true, message: 'Review recorded' });
  });

  async function handler() {
    const instance = await createManager().createBotInstance({
      ...mockIntegration,
      config: { allowedUserIds: ['remote-42'] },
    });
    return vi
      .mocked(instance.client.on)
      .mock.calls.find(([event]) => event === 'interactionCreate')?.[1] as (
      event: unknown,
    ) => Promise<void>;
  }

  it.each(['approve', 'reject'])(
    'binds %s to bot organization and actual Discord actor/channel',
    async (decision) => {
      const callback = await handler();
      const event = interaction(`agent-review:${token}:${decision}`);
      await callback(event);
      expect(resolveReview).toHaveBeenCalledWith({
        organizationId: 'org-1',
        remoteUserId: 'remote-42',
        channelId: 'channel-42',
        token,
        decision,
      });
      expect(event.answers).toEqual([
        ['deferReply', { ephemeral: true }],
        ['editReply', { content: 'Review recorded' }],
      ]);
    },
  );

  it('keeps the bot allowlist guard in front of review resolution', async () => {
    const callback = await handler();
    const event = {
      ...interaction(`agent-review:${token}:approve`),
      user: { id: 'someone-else' },
    };
    await callback(event);
    expect(resolveReview).not.toHaveBeenCalled();
    expect(event.answers).toEqual([
      [
        'reply',
        {
          content: 'You are not authorized to use this bot.',
          ephemeral: true,
        },
      ],
    ]);
  });

  it('does not resolve a review without its actual channel', async () => {
    const callback = await handler();
    const event = {
      ...interaction(`agent-review:${token}:approve`),
      channelId: null,
    };
    await callback(event);
    expect(resolveReview).not.toHaveBeenCalled();
    expect(event.answers).toEqual([
      ['deferReply', { ephemeral: true }],
      ['editReply', { content: expect.stringContaining('may have expired') }],
    ]);
  });

  it('shows a generic ephemeral error without exposing API details', async () => {
    resolveReview.mockRejectedValue(
      new Error('secret-token/internal-version-detail'),
    );
    const callback = await handler();
    const event = interaction(`agent-review:${token}:reject`);
    await callback(event);
    expect(event.answers).toEqual([
      ['deferReply', { ephemeral: true }],
      ['editReply', { content: expect.stringContaining('may have expired') }],
    ]);
    expect(JSON.stringify(event.answers)).not.toContain('secret-token');
  });

  it.each([
    `agent-review:${token}:publish`,
    'agent-review:invalid:approve',
    `agent-review:${token}:approve:org-spoof`,
    `agent-review:${token}:approve\n`,
  ])('ignores malformed review callback %s', async (customId) => {
    const callback = await handler();
    const event = interaction(customId);
    await callback(event);
    expect(resolveReview).not.toHaveBeenCalled();
    expect(event.answers).toEqual([]);
  });

  it('preserves workflow cancellation callbacks', async () => {
    const callback = await handler();
    const event = interaction('confirm:cancel');
    await callback(event);
    expect(resolveReview).not.toHaveBeenCalled();
    expect(event.answers).toEqual([
      [
        'update',
        {
          components: [],
          content: 'Cancelled. Use /workflows to start again.',
        },
      ],
    ]);
  });
});
