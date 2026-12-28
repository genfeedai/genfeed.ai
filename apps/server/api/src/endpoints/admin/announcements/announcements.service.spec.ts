import { AnnouncementsService as AnnouncementsCollectionService } from '@api/collections/announcements/services/announcements.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { ANNOUNCEMENT_BROADCAST_ACTION_IDS } from '@api/endpoints/admin/announcements/announcement-broadcast-workflow-definition';
import { AdminAnnouncementsModule } from '@api/endpoints/admin/announcements/announcements.module';
import { AdminAnnouncementsService } from '@api/endpoints/admin/announcements/announcements.service';
import { DiscordAnnouncementSenderService } from '@api/endpoints/admin/announcements/discord-announcement-sender.service';
import type { BroadcastAnnouncementDto } from '@api/endpoints/admin/announcements/dto/broadcast-announcement.dto';
import { ProviderCreditReporter } from '@api/services/integrations/_shared/provider-credit-reporter';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { CredentialPlatform } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import {
  isCrossOrgUnsafe,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import { RedisService } from '@libs/redis/redis.service';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

vi.mock('@libs/utils/encryption/encryption.util');

const outages = new Set<string>();
const mockTweetFn = vi.fn().mockResolvedValue({ data: { id: 'tweet-123' } });
vi.mock('twitter-api-v2', () => ({
  TwitterApi: vi.fn(function TwitterApiMock() {
    return { v2: { tweet: mockTweetFn } };
  }),
}));

type WorkflowActionHandler = (context: {
  input: Record<string, unknown>;
}) => Promise<unknown> | unknown;

describe('AdminAnnouncementsService', () => {
  let service: AdminAnnouncementsService;
  let announcementsCollectionService: vi.Mocked<AnnouncementsCollectionService>;
  let credentialsService: vi.Mocked<CredentialsService>;
  let discordSender: { send: ReturnType<typeof vi.fn> };
  let workflowActions: Map<string, WorkflowActionHandler>;
  let workflowRunner: {
    registerAction: ReturnType<typeof vi.fn>;
    registerWorkflow: ReturnType<typeof vi.fn>;
    runWorkflow: ReturnType<typeof vi.fn>;
  };

  const authorId = testId('user');
  const organizationId = testId('org');

  const mockAnnouncement = {
    id: testId('announcement'),
    config: { channels: ['discord'], discordStatus: 'delivered' },
    content: 'Test announcement',
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
  };
  const mockAnnouncementView = {
    body: 'Test announcement',
    channels: ['discord'],
    createdAt: mockAnnouncement.createdAt,
    discordStatus: 'delivered',
    id: mockAnnouncement.id,
  };

  beforeEach(async () => {
    workflowActions = new Map();
    discordSender = {
      send: vi.fn().mockResolvedValue({ status: 'delivered' }),
    };
    workflowRunner = {
      registerAction: vi.fn(
        (actionId: string, handler: WorkflowActionHandler) => {
          workflowActions.set(actionId, handler);
        },
      ),
      registerWorkflow: vi.fn(),
      runWorkflow: vi.fn(
        async ({ inputValues }: { inputValues: Record<string, unknown> }) => {
          const input = inputValues as Record<string, unknown>;
          const discord = await workflowActions.get(
            ANNOUNCEMENT_BROADCAST_ACTION_IDS.PUBLISH_DISCORD,
          )?.({ input });
          const twitter = await workflowActions.get(
            ANNOUNCEMENT_BROADCAST_ACTION_IDS.PUBLISH_TWITTER,
          )?.({ input });
          const result = await workflowActions.get(
            ANNOUNCEMENT_BROADCAST_ACTION_IDS.PERSIST,
          )?.({ input: { ...input, discord, twitter } });
          return { provenance: {}, result };
        },
      ),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminAnnouncementsService,
        {
          provide: ProviderCreditReporter,
          useValue: {
            refused: (name: string) => outages.add(name),
            recovered: (name: string) => outages.delete(name),
          },
        },
        {
          provide: AnnouncementsCollectionService,
          useValue: {
            createAnnouncement: vi.fn(),
            findOne: vi.fn(),
            findOneSelect: delegateFindOneSelect(),
            getAll: vi.fn(),
          },
        },
        {
          provide: CredentialsService,
          useValue: {
            findOne: vi.fn(),
            findOneSelect: delegateFindOneSelect(),
          },
        },
        {
          provide: LoggerService,
          useValue: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
        },
        {
          provide: DiscordAnnouncementSenderService,
          useValue: discordSender,
        },
        {
          provide: SystemWorkflowRunnerService,
          useValue: workflowRunner,
        },
      ],
    }).compile();

    service = module.get<AdminAnnouncementsService>(AdminAnnouncementsService);
    announcementsCollectionService = module.get(AnnouncementsCollectionService);
    credentialsService = module.get(CredentialsService);
    service.onModuleInit();
    announcementsCollectionService.findOne.mockResolvedValue(
      mockAnnouncement as never,
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('starts with the providers its module registers', async () => {
    const registered = (
      Reflect.getMetadata('providers', AdminAnnouncementsModule) as {
        name: string;
      }[]
    ).filter(({ name }) => !name.endsWith('Guard'));

    const module = await Test.createTestingModule({
      providers: [
        ...(registered as never[]),
        { provide: AnnouncementsCollectionService, useValue: {} },
        { provide: CredentialsService, useValue: {} },
        { provide: LoggerService, useValue: {} },
        { provide: RedisService, useValue: {} },
        { provide: SystemWorkflowRunnerService, useValue: workflowRunner },
      ],
    }).compile();

    expect(module.get(AdminAnnouncementsService)).toBeInstanceOf(
      AdminAnnouncementsService,
    );
  });

  describe('broadcast', () => {
    it('should broadcast to discord and persist announcement', async () => {
      const dto: BroadcastAnnouncementDto = {
        body: 'Hello world',
        channels: ['discord'],
        discordChannelId: 'channel-123',
      };

      announcementsCollectionService.createAnnouncement.mockResolvedValue(
        mockAnnouncement as never,
      );

      const result = await service.broadcast(authorId, organizationId, dto);

      expect(discordSender.send).toHaveBeenCalledWith({
        channelId: 'channel-123',
        message: 'Hello world',
        orgId: organizationId,
      });
      expect(result).toEqual(mockAnnouncementView);
    });

    it('reads the persisted announcement back scoped to the broadcasting organization (CLOUD guard)', async () => {
      announcementsCollectionService.createAnnouncement.mockResolvedValue(
        mockAnnouncement as never,
      );
      let wasCrossOrg = true;
      announcementsCollectionService.findOne.mockImplementation(async () => {
        wasCrossOrg = isCrossOrgUnsafe();
        return mockAnnouncement as never;
      });

      await runWithTenantContext({ organizationId }, () =>
        service.broadcast(authorId, organizationId, {
          body: 'Hello',
          channels: ['discord'],
          discordChannelId: 'channel-123',
        }),
      );

      expect(announcementsCollectionService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ isDeleted: false, organizationId }),
      );
      expect(wasCrossOrg).toBe(false);
    });

    it('should throw BadRequestException when discord channel is missing', async () => {
      const dto: BroadcastAnnouncementDto = {
        body: 'Hello',
        channels: ['discord'],
      };

      await expect(
        service.broadcast(authorId, organizationId, dto),
      ).rejects.toThrow(BadRequestException);
    });

    it('reports an X announcement credit refusal even when the workflow records a failed channel', async () => {
      outages.clear();
      credentialsService.findOne.mockResolvedValue({
        accessToken: 'encrypted-token',
        externalHandle: '@testhandle',
      } as never);
      vi.mocked(EncryptionUtil.decrypt).mockReturnValue('plain-token');
      mockTweetFn.mockRejectedValueOnce({
        code: 402,
        data: { title: 'CreditsDepleted' },
      });
      announcementsCollectionService.createAnnouncement.mockResolvedValue(
        mockAnnouncement as never,
      );
      await service.broadcast(authorId, organizationId, {
        body: 'Update',
        channels: ['twitter'],
      });
      expect([...outages]).toEqual(['twitter']);
    });

    it('should publish to twitter when twitter channel is included', async () => {
      const dto: BroadcastAnnouncementDto = {
        body: 'Tweet me',
        channels: ['twitter'],
      };

      const mockCredential = {
        accessToken: 'encrypted-token',
        externalHandle: '@testhandle',
      };

      credentialsService.findOne.mockResolvedValue(mockCredential as never);
      vi.mocked(EncryptionUtil.decrypt).mockReturnValue('plain-token');
      mockTweetFn.mockResolvedValue({ data: { id: 'tweet-123' } });

      announcementsCollectionService.createAnnouncement.mockResolvedValue(
        mockAnnouncement as never,
      );

      const result = await service.broadcast(authorId, organizationId, dto);

      expect(credentialsService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ platform: CredentialPlatform.TWITTER }),
      );
      expect(mockTweetFn).toHaveBeenCalledWith('Tweet me');
      expect(
        announcementsCollectionService.createAnnouncement,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          config: expect.objectContaining({
            tweetId: 'tweet-123',
            tweetUrl: expect.stringContaining('tweet-123'),
          }),
        }),
      );
      expect(result).toEqual(mockAnnouncementView);
    });

    it('should use tweetText over body when provided for twitter', async () => {
      const dto: BroadcastAnnouncementDto = {
        body: 'Full announcement body',
        channels: ['twitter'],
        tweetText: 'Short tweet',
      };

      credentialsService.findOne.mockResolvedValue({
        accessToken: 'enc',
        externalHandle: 'user',
      } as never);
      vi.mocked(EncryptionUtil.decrypt).mockReturnValue('token');
      mockTweetFn.mockResolvedValue({ data: { id: 'tw-1' } });

      announcementsCollectionService.createAnnouncement.mockResolvedValue(
        mockAnnouncement as never,
      );

      await service.broadcast(authorId, organizationId, dto);

      expect(mockTweetFn).toHaveBeenCalledWith('Short tweet');
    });

    it('should continue and persist if twitter credential is missing', async () => {
      const dto: BroadcastAnnouncementDto = {
        body: 'Announcement',
        channels: ['twitter'],
      };

      credentialsService.findOne.mockResolvedValue(null);
      announcementsCollectionService.createAnnouncement.mockResolvedValue(
        mockAnnouncement as never,
      );

      const result = await service.broadcast(authorId, organizationId, dto);

      expect(result).toEqual(mockAnnouncementView);
      const createInput =
        announcementsCollectionService.createAnnouncement.mock.calls[0]?.[0];
      expect(createInput?.config).not.toHaveProperty('tweetId');
    });

    it.each([
      {
        sent: { messageUrl: 'https://discord.test/1', status: 'delivered' },
        stored: {
          discordMessageUrl: 'https://discord.test/1',
          discordStatus: 'delivered',
        },
      },
      {
        sent: { reason: 'Missing Access', status: 'failed' },
        stored: { discordStatus: 'failed' },
      },
      {
        sent: { reason: 'no answer', status: 'unknown' },
        stored: { discordStatus: 'unknown' },
      },
    ])(
      'records $sent.status when that is what Discord did',
      async ({ sent, stored }) => {
        discordSender.send.mockResolvedValue(sent);
        announcementsCollectionService.createAnnouncement.mockResolvedValue(
          mockAnnouncement as never,
        );

        await service.broadcast(authorId, organizationId, {
          body: 'Launch day',
          channels: ['discord'],
          discordChannelId: 'channel-123',
        });

        const config = announcementsCollectionService.createAnnouncement.mock
          .calls[0]?.[0].config as Record<string, unknown>;
        expect(config).toMatchObject(stored);
        expect(config).not.toHaveProperty('discordDelivered');
      },
    );

    it('should persist with no channels', async () => {
      const dto: BroadcastAnnouncementDto = {
        body: 'Silent announcement',
        channels: [],
      };

      announcementsCollectionService.createAnnouncement.mockResolvedValue(
        mockAnnouncement as never,
      );

      const result = await service.broadcast(authorId, organizationId, dto);

      expect(discordSender.send).not.toHaveBeenCalled();
      expect(credentialsService.findOne).not.toHaveBeenCalled();
      expect(result).toEqual(mockAnnouncementView);
    });
  });

  describe('getHistory', () => {
    const pageOf = (docs: unknown[], totalDocs = docs.length) => ({
      docs,
      hasNextPage: false,
      hasPrevPage: false,
      limit: 20,
      nextPage: null,
      page: 1,
      pagingCounter: 1,
      prevPage: null,
      totalDocs,
      totalPages: 1,
    });

    it('returns the requested page with its total from the collection service', async () => {
      const result = pageOf([mockAnnouncement], 31);
      announcementsCollectionService.getAll.mockResolvedValue(result as never);

      const history = await service.getHistory({ limit: 10, page: 2 });

      expect(announcementsCollectionService.getAll).toHaveBeenCalledWith(
        2,
        10,
        undefined,
      );
      expect(history).toEqual({ ...result, docs: [mockAnnouncementView] });
    });

    it.each([
      ['said delivered', { discordDelivered: true }, 'unknown'],
      ['said not delivered', { discordDelivered: false }, 'failed'],
    ])(
      'shows an older announcement that %s without claiming more than is known',
      async (_case, config, discordStatus) => {
        announcementsCollectionService.getAll.mockResolvedValue(
          pageOf([
            {
              ...mockAnnouncement,
              config: { channels: ['discord'], ...config },
            },
          ]) as never,
        );

        const { docs } = await service.getHistory({ limit: 10, page: 1 });

        expect(docs).toEqual([{ ...mockAnnouncementView, discordStatus }]);
      },
    );

    it('hands the search term to the collection read', async () => {
      announcementsCollectionService.getAll.mockResolvedValue(
        pageOf([]) as never,
      );

      await service.getHistory({ limit: 10, page: 1, search: 'launch' });

      expect(announcementsCollectionService.getAll).toHaveBeenCalledWith(
        1,
        10,
        'launch',
      );
    });

    it('reads the platform-wide history outside the superadmin tenant (CLOUD guard)', async () => {
      let wasCrossOrg = false;
      announcementsCollectionService.getAll.mockImplementation(async () => {
        wasCrossOrg = isCrossOrgUnsafe();
        return pageOf([]) as never;
      });

      await runWithTenantContext({ organizationId }, () =>
        service.getHistory({ limit: 20, page: 1 }),
      );

      expect(wasCrossOrg).toBe(true);
    });

    it('returns an empty page when no announcements exist', async () => {
      announcementsCollectionService.getAll.mockResolvedValue(
        pageOf([]) as never,
      );

      const result = await service.getHistory({ limit: 20, page: 1 });

      expect(result.docs).toEqual([]);
      expect(result.totalDocs).toBe(0);
    });
  });
});
