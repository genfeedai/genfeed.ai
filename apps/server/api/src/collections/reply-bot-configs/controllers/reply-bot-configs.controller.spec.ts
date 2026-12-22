vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeCollection: vi.fn((_req, _serializer, data) => data.docs || data),
  serializeSingle: vi.fn((_req, _serializer, data) => data),
}));

import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { ReplyBotConfigsController } from '@api/collections/reply-bot-configs/controllers/reply-bot-configs.controller';
import { ReplyBotConfigsService } from '@api/collections/reply-bot-configs/services/reply-bot-configs.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { AuthorReplyLoopService } from '@api/services/reply-bot/author-reply-loop.service';
import { ReplyBotOrchestratorService } from '@api/services/reply-bot/reply-bot-orchestrator.service';
import { ReplyPostWatchService } from '@api/services/reply-bot/reply-post-watch.service';
import { ReplyTargetDiscoveryService } from '@api/services/reply-bot/reply-target-discovery.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';

describe('ReplyBotConfigsController', () => {
  let controller: ReplyBotConfigsController;
  let replyBotOrchestratorService: ReplyBotOrchestratorService;

  const mockUser = {
    brandId: 'brand-123',
    id: 'auth-provider-user',
    organizationId: 'org-123',
    userId: 'user-123',
  } as never;

  const mockReplyBotConfigsService = {
    assertCredentialInOrganization: vi.fn(),
    create: vi.fn(),
    findAll: vi.fn(),
    findOne: vi.fn(),
    findOneById: vi.fn(),
    patch: vi.fn(),
    remove: vi.fn(),
  };

  const mockLoggerService = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  const mockReplyBotOrchestratorService = {
    orchestrate: vi.fn(),
    queueOrganizationBots: vi.fn(),
    testReplyGeneration: vi.fn(),
  };

  const mockReplyTargetDiscoveryService = {
    addTarget: vi.fn(),
    discover: vi.fn(),
  };

  const mockAuthorReplyLoopService = { ensureAuthorResponder: vi.fn() };
  const mockReplyPostWatchService = { schedulePostWatch: vi.fn() };
  const mockPrisma = {
    brand: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
        where.id === 'brand-123' && where.organizationId === 'org-123'
          ? { id: 'brand-123' }
          : null,
      ),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ReplyBotConfigsController],
      providers: [
        {
          provide: ReplyBotConfigsService,
          useValue: mockReplyBotConfigsService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
        {
          provide: ReplyBotOrchestratorService,
          useValue: mockReplyBotOrchestratorService,
        },
        {
          provide: AuthorReplyLoopService,
          useValue: mockAuthorReplyLoopService,
        },
        {
          provide: ReplyPostWatchService,
          useValue: mockReplyPostWatchService,
        },
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
        {
          provide: ReplyTargetDiscoveryService,
          useValue: mockReplyTargetDiscoveryService,
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<ReplyBotConfigsController>(
      ReplyBotConfigsController,
    );
    replyBotOrchestratorService = module.get<ReplyBotOrchestratorService>(
      ReplyBotOrchestratorService,
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('YouTube stays inside the Genfeed app', () => {
    it.each(OUTSIDE_CALLERS)(
      'leaves YouTube reply bots out of the list for %s',
      (_name, context) => {
        const query = runWithActionOrigin(context, () =>
          controller.buildFindAllQuery(mockUser, {} as never),
        );

        // a bot with no stored platform stays in the list
        expect(JSON.stringify(query.where.OR)).toContain('youtube');
        expect(query.where.OR).toHaveLength(2);
        expect(query.where.organizationId).toBe('org-123');
      },
    );

    it.each(IN_APP_CALLERS)(
      'lists every reply bot, YouTube included, for %s',
      (_name, context) => {
        const query = runWithActionOrigin(context, () =>
          controller.buildFindAllQuery(mockUser, {} as never),
        );

        expect(query.where).not.toHaveProperty('OR');
      },
    );
  });

  describe('brand named in the request body', () => {
    const calls = [
      [
        'ensureAuthorResponder',
        (brandId: string) =>
          controller.ensureAuthorResponder(mockUser, { brandId } as never),
        mockAuthorReplyLoopService.ensureAuthorResponder,
      ],
      [
        'schedulePostWatch',
        (brandId: string) =>
          controller.schedulePostWatch(mockUser, {
            brandId,
            externalPostId: 'post-1',
          } as never),
        mockReplyPostWatchService.schedulePostWatch,
      ],
    ] as const;

    it.each(calls)('%s serves an own brand', async (_name, call, service) => {
      await call('brand-123');

      expect(service).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId: 'brand-123',
          organizationId: 'org-123',
        }),
      );
    });

    it.each(calls)(
      "%s refuses a brand that is not the organization's",
      async (_name, call, service) => {
        await expect(call('brand-elsewhere')).rejects.toThrow(
          "Brand with identifier 'brand-elsewhere' not found",
        );
        expect(service).not.toHaveBeenCalled();
      },
    );
  });

  describe('testReplyGeneration', () => {
    it('should delegate to orchestrator service and return generated reply', async () => {
      const mockReply = { replyText: 'Hello there!' };
      mockReplyBotOrchestratorService.testReplyGeneration.mockResolvedValue(
        mockReply,
      );

      const body = { author: 'testuser', content: 'Hello world' };
      const result = await controller.testReplyGeneration(
        'config-1',
        mockUser,
        body,
      );

      expect(
        replyBotOrchestratorService.testReplyGeneration,
      ).toHaveBeenCalledWith('config-1', 'org-123', {
        author: 'testuser',
        content: 'Hello world',
      });
      expect(result).toEqual(mockReply);
    });
  });

  describe('triggerPolling', () => {
    it('should trigger polling and return job id', async () => {
      mockReplyBotOrchestratorService.queueOrganizationBots.mockResolvedValue(
        'job-abc-123',
      );

      const result = await controller.triggerPolling(mockUser, {
        credentialId: 'cred-1',
      });

      expect(
        replyBotOrchestratorService.queueOrganizationBots,
      ).toHaveBeenCalledWith('org-123', 'cred-1');
      expect(result).toEqual({ jobId: 'job-abc-123' });
    });

    it('queues no job for a credential of another organization', async () => {
      mockReplyBotConfigsService.assertCredentialInOrganization.mockRejectedValue(
        new Error('Credential not found'),
      );

      await expect(
        controller.triggerPolling(mockUser, { credentialId: 'cred-other' }),
      ).rejects.toThrow('Credential not found');

      expect(
        mockReplyBotConfigsService.assertCredentialInOrganization,
      ).toHaveBeenCalledWith('org-123', 'cred-other');
      expect(
        mockReplyBotOrchestratorService.queueOrganizationBots,
      ).not.toHaveBeenCalled();
    });
  });

  describe('warm-up target discovery', () => {
    it('suggests targets scoped to the caller organization', async () => {
      mockReplyTargetDiscoveryService.discover.mockResolvedValue([
        { followersCount: 5000, username: 'someone' },
      ]);

      const result = await controller.discoverReplyTargets(mockUser, {
        brandId: 'brand-123',
        maxResults: 5,
        query: 'indie hackers',
      });

      expect(mockReplyTargetDiscoveryService.discover).toHaveBeenCalledWith({
        brandId: 'brand-123',
        maxResults: 5,
        organizationId: 'org-123',
        query: 'indie hackers',
      });
      expect(result).toEqual([{ followersCount: 5000, username: 'someone' }]);
    });

    it('adds a monitored target for the caller', async () => {
      mockReplyTargetDiscoveryService.addTarget.mockResolvedValue({
        botConfigId: 'bot-1',
        monitoredAccountId: 'acc-1',
        username: 'someone',
      });

      const result = await controller.addReplyTarget(mockUser, {
        brandId: 'brand-123',
        username: '@someone',
      });

      expect(mockReplyTargetDiscoveryService.addTarget).toHaveBeenCalledWith({
        brandId: 'brand-123',
        organizationId: 'org-123',
        userId: 'auth-provider-user',
        username: '@someone',
      });
      expect(result.monitoredAccountId).toBe('acc-1');
    });
  });
});
