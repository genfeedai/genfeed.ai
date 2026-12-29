import { BotsLivestreamService } from '@api/collections/bots/services/bots-livestream.service';
import { BotPlatform } from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('BotsLivestreamService', () => {
  const prisma = {
    bot: { findFirst: vi.fn() },
    livestreamBotSession: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
  };
  const deliveryService = { deliverMessage: vi.fn() };
  const loggerService = {
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const speechToText = { transcribeUrl: vi.fn() };
  const runtimeService = {
    buildContextAwareQuestion: vi.fn(),
    getDeliveryEligibility: vi.fn(),
    resolveContextState: vi.fn(() => ({})),
  };

  let service: BotsLivestreamService;

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.livestreamBotSession.findMany.mockResolvedValue([]);
    prisma.livestreamBotSession.findFirst.mockResolvedValue(null);
    prisma.livestreamBotSession.create.mockResolvedValue(
      sessionRow('session-new', {
        botId: 'bot-1',
        organizationId: 'org-1',
        status: 'stopped',
      }),
    );
    prisma.bot.findFirst.mockResolvedValue(null);
    runtimeService.getDeliveryEligibility.mockReturnValue({ allowed: false });
    runtimeService.buildContextAwareQuestion.mockReturnValue('Say hello');

    service = new BotsLivestreamService(
      prisma as never,
      deliveryService as never,
      loggerService as never,
      speechToText as never,
      runtimeService as never,
    );
  });

  it('transcribes linked host audio at the shared price, for the bot owner', async () => {
    speechToText.transcribeUrl.mockResolvedValue({ text: 'Welcome back' });

    await service.ingestTranscriptChunk(
      {
        ...botRow('bot-1'),
        brandId: 'brand-1',
        userId: 'user-1',
      } as never,
      { audioUrl: 'https://cdn.example.com/host.mp3', language: 'en' },
    );

    expect(speechToText.transcribeUrl).toHaveBeenCalledWith(
      'https://cdn.example.com/host.mp3',
      expect.objectContaining({
        brandId: 'brand-1',
        language: 'en',
        organizationId: 'org-1',
        userId: 'user-1',
      }),
    );
  });

  it('never prices host speech that arrives as text', async () => {
    await service.ingestTranscriptChunk(botRow('bot-1') as never, {
      text: 'Welcome back',
    });

    expect(speechToText.transcribeUrl).not.toHaveBeenCalled();
  });

  it('processes only active livestream sessions for the workflow organization', async () => {
    prisma.livestreamBotSession.findMany.mockResolvedValue([
      sessionRow('session-1', {
        botId: 'bot-1',
        organizationId: 'org-1',
        status: 'active',
      }),
      sessionRow('session-2', {
        botId: 'bot-2',
        organizationId: 'org-1',
        status: 'paused',
      }),
    ]);
    prisma.bot.findFirst.mockResolvedValue(botRow('bot-1'));
    prisma.livestreamBotSession.findFirst.mockResolvedValue(
      sessionRow('session-1', {
        botId: 'bot-1',
        organizationId: 'org-1',
        status: 'active',
      }),
    );

    const sessions =
      await service.discoverActiveSessionsForOrganization('org-1');
    const session = sessions[0];
    if (!session) throw new Error('Expected an active session');
    const result = await service.loadActiveSessionContext('org-1', session.id);

    expect(prisma.livestreamBotSession.findMany).toHaveBeenCalledWith({
      where: { isDeleted: false, organizationId: 'org-1' },
    });
    expect(prisma.bot.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.bot.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'bot-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
    expect(sessions).toHaveLength(1);
    expect(result).toMatchObject({ sessionId: 'session-1', status: 'loaded' });
  });

  it('skips active sessions whose bot is missing or deleted', async () => {
    prisma.livestreamBotSession.findMany.mockResolvedValue([
      sessionRow('session-1', {
        botId: 'missing-bot',
        organizationId: 'org-1',
        status: 'active',
      }),
    ]);
    prisma.bot.findFirst.mockResolvedValue(null);
    prisma.livestreamBotSession.findFirst.mockResolvedValue(
      sessionRow('session-1', {
        botId: 'missing-bot',
        organizationId: 'org-1',
        status: 'active',
      }),
    );

    const [session] =
      await service.discoverActiveSessionsForOrganization('org-1');
    if (!session) throw new Error('Expected an active session');
    const result = await service.loadActiveSessionContext('org-1', session.id);

    expect(result).toMatchObject({ sessionId: 'session-1', status: 'skipped' });
  });

  it('discovers only eligible delivery targets for one loaded session', async () => {
    runtimeService.getDeliveryEligibility.mockReturnValue({ allowed: true });
    prisma.bot.findFirst.mockResolvedValue(
      botRow('bot-1', {
        targets: [
          {
            channelId: 'channel-1',
            isEnabled: true,
            platform: BotPlatform.TWITCH,
          },
          {
            channelId: 'disabled',
            isEnabled: false,
            platform: BotPlatform.YOUTUBE,
          },
        ],
      }),
    );
    prisma.livestreamBotSession.findFirst.mockResolvedValue(
      sessionRow('session-1', {
        botId: 'bot-1',
        organizationId: 'org-1',
        status: 'active',
      }),
    );
    const result = await service.discoverActiveSessionTargets('org-1', {
      sessionId: 'session-1',
      status: 'loaded',
    });

    expect(result.items).toHaveLength(1);
    expect(result.baseInput).toMatchObject({ sessionId: 'session-1' });
  });

  it('posts automatically to Twitch and never to YouTube', async () => {
    runtimeService.getDeliveryEligibility.mockReturnValue({ allowed: true });
    const youtube = {
      channelId: 'youtube-1',
      credentialId: 'credential-1',
      isEnabled: true,
      platform: BotPlatform.YOUTUBE,
    };
    const twitch = {
      channelId: 'twitch-1',
      credentialId: 'credential-2',
      isEnabled: true,
      platform: BotPlatform.TWITCH,
    };
    prisma.bot.findFirst.mockResolvedValue(
      botRow('bot-1', { targets: [youtube, twitch] }),
    );
    const session = sessionRow('session-1', {
      botId: 'bot-1',
      organizationId: 'org-1',
      status: 'active',
    });
    prisma.livestreamBotSession.findFirst.mockResolvedValue(session);
    prisma.livestreamBotSession.update.mockResolvedValue(session);
    deliveryService.deliverMessage.mockResolvedValue({});

    const discovered = await service.discoverActiveSessionTargets('org-1', {
      sessionId: 'session-1',
      status: 'loaded',
    });
    expect(discovered.items).toEqual([twitch]);

    // The delivery step can run without the discovery before it.
    await expect(
      service.deliverActiveSessionTarget('org-1', {
        item: youtube,
        sessionId: 'session-1',
      }),
    ).resolves.toMatchObject({ status: 'skipped' });
    expect(deliveryService.deliverMessage).not.toHaveBeenCalled();
    await expect(
      service.deliverActiveSessionTarget('org-1', {
        item: twitch,
        sessionId: 'session-1',
      }),
    ).resolves.toMatchObject({ status: 'processed' });
  });

  it('returns no work when the organization has no active sessions', async () => {
    prisma.livestreamBotSession.findMany.mockResolvedValue([
      sessionRow('session-1', {
        botId: 'bot-1',
        organizationId: 'org-1',
        status: 'paused',
      }),
    ]);

    const result = await service.discoverActiveSessionsForOrganization('org-1');

    expect(prisma.bot.findFirst).not.toHaveBeenCalled();
    expect(result).toEqual([]);
  });

  it('leaves out a session that started more than a day ago', async () => {
    const startedHoursAgo = (id: string, hours: number) =>
      sessionRow(id, {
        botId: 'bot-1',
        organizationId: 'org-1',
        startedAt: new Date(Date.now() - hours * 60 * 60 * 1000).toISOString(),
        status: 'active',
      });
    prisma.livestreamBotSession.findMany.mockResolvedValue([
      startedHoursAgo('abandoned', 25),
      startedHoursAgo('live', 23),
    ]);

    const sessions =
      await service.discoverActiveSessionsForOrganization('org-1');

    expect(sessions.map((session) => session.id)).toEqual(['live']);
  });

  it('keeps an old session in service once someone resumes it', async () => {
    prisma.livestreamBotSession.findFirst.mockResolvedValue(
      sessionRow('session-1', {
        botId: 'bot-1',
        organizationId: 'org-1',
        startedAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
        status: 'paused',
      }),
    );
    prisma.livestreamBotSession.update.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        ...sessionRow('session-1', {
          botId: 'bot-1',
          organizationId: 'org-1',
          status: 'paused',
        }),
        ...data,
      }),
    );

    const resumed = await service.resumeSession(botRow('bot-1') as never);
    prisma.livestreamBotSession.findMany.mockResolvedValue([resumed]);
    const sessions =
      await service.discoverActiveSessionsForOrganization('org-1');

    expect(sessions.map((session) => session.id)).toEqual(['session-1']);
  });

  it('fails closed when creating a session without organizationId', async () => {
    await expect(
      service.getOrCreateSession(
        botRow('bot-1', { organizationId: undefined }) as never,
      ),
    ).rejects.toThrow(
      "Livestream bot is missing a resolvable 'organization' id",
    );
    expect(prisma.livestreamBotSession.create).not.toHaveBeenCalled();
  });

  it('does not create a session from the Document organization alias', async () => {
    await expect(
      service.getOrCreateSession(
        botRow('bot-1', {
          organization: 'org-1',
          organizationId: undefined,
        }) as never,
      ),
    ).rejects.toThrow(
      "Livestream bot is missing a resolvable 'organization' id",
    );
    expect(prisma.livestreamBotSession.create).not.toHaveBeenCalled();
  });
});

function sessionRow(
  id: string,
  data: {
    botId: string;
    organizationId: string;
    startedAt?: string;
    status: string;
  },
): Record<string, unknown> {
  return {
    createdAt: new Date('2026-06-24T09:00:00.000Z'),
    data,
    id,
    isDeleted: false,
    updatedAt: new Date('2026-06-24T09:00:00.000Z'),
  };
}

function botRow(
  id: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    brandId: 'brand-1',
    id,
    isDeleted: false,
    livestreamSettings: {},
    organizationId: 'org-1',
    targets: [],
    userId: 'user-1',
    ...overrides,
  };
}
