import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { TikTokBookingAudienceService } from '@api/collections/credentials/services/tiktok-booking-audience.service';
import { tikTokWarmupSignals } from '@api/collections/credentials/services/tiktok-booking-audience.testing';
import { SchedulesService } from '@api/collections/schedules/services/schedules.service';
import { ValidationException } from '@api/exceptions/validation.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  CredentialPlatform,
  TargetValidationState,
} from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { Test, TestingModule } from '@nestjs/testing';

vi.mock('openai', () => {
  return {
    __esModule: true,
    default: vi.fn().mockImplementation(() => ({
      chat: {
        completions: {
          create: vi.fn(),
        },
      },
    })),
  };
});

describe('SchedulesService', () => {
  let service: SchedulesService;

  const accounts: {
    id: string;
    organizationId: string;
    warmupSignals: unknown;
  }[] = [];
  const mockPrismaService = {
    credential: {
      findMany: async ({
        where,
      }: {
        where: { id: { in: string[] }; organizationId: string };
      }) =>
        accounts.filter(
          (account) =>
            where.id.in.includes(account.id) &&
            account.organizationId === where.organizationId,
        ),
    },
    contentPerformance: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    post: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  };

  const tiktokAudience = {
    refreshForBooking: vi.fn(async () => {}),
  };

  const mockConfigService = {
    get: vi.fn().mockReturnValue('test-api-key'),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SchedulesService,
        {
          provide: TikTokBookingAudienceService,
          useValue: tiktokAudience,
        },
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    service = module.get<SchedulesService>(SchedulesService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('channel capabilities', () => {
    it('should expose supported scheduler channels', () => {
      expect(
        service
          .listChannelCapabilities()
          .map((capability) => capability.platform),
      ).toEqual([
        CredentialPlatform.YOUTUBE,
        CredentialPlatform.TIKTOK,
        CredentialPlatform.INSTAGRAM,
        CredentialPlatform.TWITTER,
        CredentialPlatform.LINKEDIN,
        CredentialPlatform.BEEHIIV,
        CredentialPlatform.GHOST,
        CredentialPlatform.WORDPRESS,
        CredentialPlatform.FACEBOOK,
        CredentialPlatform.THREADS,
        CredentialPlatform.BLUESKY,
        CredentialPlatform.MEDIUM,
        CredentialPlatform.DEV_TO,
        CredentialPlatform.GENFEED,
        CredentialPlatform.DISCORD,
        CredentialPlatform.SLACK,
        CredentialPlatform.TELEGRAM,
      ]);
    });

    it('should expose hidden channel stubs when requested', () => {
      expect(
        service
          .listChannelCapabilities({ includeHidden: true })
          .map((capability) => capability.platform),
      ).toContain(CredentialPlatform.REDDIT);
    });

    it('should resolve a single channel capability', () => {
      expect(service.getChannelCapability(CredentialPlatform.YOUTUBE)).toEqual(
        expect.objectContaining({
          label: 'YouTube',
          platform: CredentialPlatform.YOUTUBE,
        }),
      );
    });

    it('should validate channel target settings through the shared contract', async () => {
      const result = await service.validateChannelTargetSettings(
        {
          media: [{ id: 'asset_1', kind: 'video' }],
          platform: CredentialPlatform.YOUTUBE,
          settings: {},
        },
        'org-1',
      );

      expect(result.validationState).toBe(TargetValidationState.INVALID);
      expect(result.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'channel_target.required_setting',
            field: 'settings.privacyStatus',
          }),
        ]),
      );
    });
  });

  describe('checking a TikTok target, as MCP does before it books', () => {
    const check = (credentialId: string | undefined, privacyLevel?: string) =>
      service.validateChannelTargetSettings(
        {
          ...(credentialId && { credentialId }),
          media: [{ id: 'video-1', kind: 'video' }],
          platform: CredentialPlatform.TIKTOK,
          publishMode: 'scheduled',
          settings: {
            musicUsageAccepted: true,
            ...(privacyLevel && { privacyLevel }),
          },
          // A caller cannot answer for TikTok.
          tiktokPrivacyOptions: ['PUBLIC_TO_EVERYONE'],
        },
        'org-1',
      );
    const connect = (id: string, organizationId: string, levels: string[]) =>
      accounts.push({
        id,
        organizationId,
        warmupSignals: tikTokWarmupSignals(id, levels),
      });

    beforeEach(() => {
      accounts.length = 0;
      connect('private-only', 'org-1', ['SELF_ONLY']);
      connect('open', 'org-1', ['PUBLIC_TO_EVERYONE', 'SELF_ONLY']);
      connect('foreign', 'org-2', ['SELF_ONLY']);
      accounts.push({
        id: 'silent',
        organizationId: 'org-1',
        warmupSignals: {},
      });
    });

    it('refuses a level the account may not use and names the allowed ones', async () => {
      expect(await check('private-only', 'public')).toMatchObject({
        errors: [
          {
            message:
              'TikTok does not allow "Everyone" for this account. It allows: Only me. Choose one of these and try again.',
          },
        ],
        valid: false,
        validationState: TargetValidationState.INVALID,
      });
    });

    it.each([
      ['private-only', 'private'],
      ['open', 'public'],
    ])('accepts what %s allows', async (account, level) => {
      expect(await check(account, level)).toMatchObject({
        validationState: TargetValidationState.VALID,
      });
    });

    it('refuses a missing level', async () => {
      expect(await check('open')).toMatchObject({ valid: false });
    });

    it.each([
      ['TikTok gave no answer', 'silent'],
      ['the account is in another organization', 'foreign'],
      ['no account is named', undefined],
    ])('warns instead of calling it valid when %s', async (_name, account) => {
      const result = await check(account, 'public');

      expect(result).toMatchObject({
        valid: true,
        validationState: TargetValidationState.WARNING,
        warnings: [{ code: 'channel_target.tiktok_privacy_unchecked' }],
      });
      expect(JSON.stringify(result.warnings)).not.toContain('Only me');
    });
  });

  describe('channel capabilities outside the Genfeed app', () => {
    const platforms = () =>
      service.listChannelCapabilities().map(({ platform }) => platform);

    it.each(OUTSIDE_CALLERS)(
      'leave YouTube out for %s',
      async (_name, origin) => {
        await runWithActionOrigin(origin, async () => {
          expect(() => service.getChannelCapability('youtube')).toThrow(
            YoutubeAppOnlyException,
          );
          await expect(
            service.validateChannelTargetSettings(
              { platform: CredentialPlatform.YOUTUBE },
              'org-1',
            ),
          ).rejects.toThrow(YoutubeAppOnlyException);
          expect(platforms()).not.toContain(CredentialPlatform.YOUTUBE);
          expect(platforms()).toContain(CredentialPlatform.INSTAGRAM);
          expect(service.getChannelCapability('instagram').label).toBe(
            'Instagram',
          );
        });
      },
    );

    it.each(IN_APP_CALLERS)('still describe YouTube to %s', (_name, origin) => {
      runWithActionOrigin(origin, () => {
        expect(platforms()).toContain(CredentialPlatform.YOUTUBE);
        expect(service.getChannelCapability('youtube').label).toBe('YouTube');
      });
    });
  });

  describe('getOptimalTime', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const NOW = Date.parse('2026-10-20T00:00:00Z');
    const FIRST_MONDAY = Date.parse('2026-08-03T13:30:00Z');
    const FIRST_THURSDAY = Date.parse('2026-07-30T18:00:00Z');

    function weekly(prefix: string, firstMs: number, weeks: number) {
      return Array.from({ length: weeks }, (_, index) => ({
        id: `${prefix}-${index}`,
        publishedAt: new Date(firstMs + index * 7 * DAY),
      }));
    }

    function measured(
      posts: { id: string; publishedAt: Date }[],
      engagementRate: number,
    ) {
      return posts.map((post) => ({
        engagementRate,
        measuredAt: new Date(post.publishedAt.getTime() + 36 * 60 * 60 * 1000),
        postId: post.id,
      }));
    }

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('returns labelled default times when there is no data', async () => {
      mockPrismaService.post.findMany.mockResolvedValue([]);

      const result = await service.getOptimalTime(
        { platform: 'Twitter' },
        'org_1',
      );

      expect(result).toMatchObject({
        basis: 'default',
        eligibleCount: 0,
        method: 'platform-default',
        platform: 'twitter',
        timezone: 'UTC',
      });
      expect(result.windows[0]).toEqual({
        endHour: 10,
        median: null,
        sampleCount: null,
        startHour: 8,
        weekday: null,
      });
      expect(
        mockPrismaService.contentPerformance.findMany,
      ).not.toHaveBeenCalled();
    });

    it("ranks the organization's slots by median engagement rate", async () => {
      const mondays = weekly('mon', FIRST_MONDAY, 12);
      const thursdays = weekly('thu', FIRST_THURSDAY, 12);
      mockPrismaService.post.findMany.mockResolvedValue([
        ...mondays,
        ...thursdays,
      ]);
      mockPrismaService.contentPerformance.findMany.mockResolvedValue([
        ...measured(mondays, 0.05),
        ...measured(thursdays, 0.02),
      ]);

      const result = await service.getOptimalTime(
        { platform: 'twitter' },
        'org_1',
      );

      expect(result.basis).toBe('learned');
      expect(result.method).toBe('median-by-slot');
      expect(result.eligibleCount).toBe(24);
      expect(result.windows).toEqual([
        {
          endHour: 15,
          median: 0.05,
          sampleCount: 12,
          startHour: 12,
          weekday: 0,
        },
        {
          endHour: 21,
          median: 0.02,
          sampleCount: 12,
          startHour: 18,
          weekday: 3,
        },
      ]);
    });

    it('does not rank posts that have no engagement rate', async () => {
      const mondays = weekly('mon', FIRST_MONDAY, 12);
      const thursdays = weekly('thu', FIRST_THURSDAY, 12);
      mockPrismaService.post.findMany.mockResolvedValue([
        ...mondays,
        ...thursdays,
      ]);
      mockPrismaService.contentPerformance.findMany.mockResolvedValue(
        measured(mondays, 0.05),
      );

      const result = await service.getOptimalTime(
        { platform: 'twitter' },
        'org_1',
      );

      expect(result.eligibleCount).toBe(12);
      expect(result.basis).toBe('default');
    });

    it('reads posts and metrics for one organization, not deleted, in scope', async () => {
      await service.getOptimalTime(
        {
          brandId: 'brand_1',
          credentialId: 'credential_1',
          platform: 'twitter',
        },
        'org_1',
      );

      expect(mockPrismaService.post.findMany.mock.calls[0][0].where).toEqual({
        brandId: 'brand_1',
        credentialId: 'credential_1',
        isDeleted: false,
        organizationId: 'org_1',
        platform: 'twitter',
        publishedAt: { gte: new Date(NOW - 90 * DAY), lte: new Date(NOW) },
      });
    });

    it('scopes the metrics read to the organization too', async () => {
      mockPrismaService.post.findMany.mockResolvedValue(
        weekly('mon', FIRST_MONDAY, 2),
      );

      await service.getOptimalTime({ platform: 'twitter' }, 'org_1');

      expect(
        mockPrismaService.contentPerformance.findMany.mock.calls[0][0].where,
      ).toMatchObject({ isDeleted: false, organizationId: 'org_1' });
    });

    it('rejects a timezone that does not exist', async () => {
      await expect(
        service.getOptimalTime(
          { platform: 'twitter', timezone: 'Not/AZone' },
          'org_1',
        ),
      ).rejects.toBeInstanceOf(ValidationException);
    });
  });

  it.each(OUTSIDE_CALLERS)(
    'refuses %s the best time to post on YouTube',
    async (_name, caller) => {
      await expect(
        runWithActionOrigin(caller, () =>
          service.getOptimalTime({ platform: 'YouTube' }, 'org_1'),
        ),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
    },
  );
});
