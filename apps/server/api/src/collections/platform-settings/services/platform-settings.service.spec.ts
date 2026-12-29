import {
  PLATFORM_FEATURE_SETTINGS_CACHE_TTL_MS,
  PLATFORM_MARGIN_UPDATED_CHANNEL,
} from '@api/collections/platform-settings/platform-settings.constants';
import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import {
  DEFAULT_PLATFORM_FEATURE_SETTINGS,
  DEFAULT_PLATFORM_FLAGS,
  FEATURED_WORKFLOW_LIMIT,
  PLATFORM_SETTING_KEY,
  UNRESOLVED_PLATFORM_FEATURE_SETTINGS,
} from '@genfeedai/contracts/constants';
import {
  DEFAULT_AGENT_CHAT_MARGIN_MULTIPLIER,
  DEFAULT_GENERATION_MARGIN_MULTIPLIER,
  getRuntimeAgentChatMarginMultiplier,
  getRuntimeMarginMultiplier,
  setRuntimeAgentChatMarginMultiplier,
  setRuntimeMarginMultiplier,
} from '@genfeedai/pricing';
import { Prisma } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import type { LoggerService } from '@libs/logger/logger.service';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('PlatformSettingsService', () => {
  const prisma = {
    $executeRaw: vi.fn(),
    platformSetting: { updateMany: vi.fn() },
  };
  const brandVisionModels = { resolve: vi.fn() };
  const xMentionAccounts = { isSelectable: vi.fn() };
  const redisService = { publish: vi.fn(), subscribe: vi.fn() };
  const logger: Partial<LoggerService> = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  let service: PlatformSettingsService;

  function buildService(env: Record<string, string> = {}) {
    return new PlatformSettingsService(
      prisma as never,
      logger as LoggerService,
      asConfigService({
        get: vi.fn((key: string) => env[key] ?? ''),
      }),
      brandVisionModels as never,
      xMentionAccounts as never,
      redisService as never,
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    setRuntimeMarginMultiplier(DEFAULT_GENERATION_MARGIN_MULTIPLIER);
    setRuntimeAgentChatMarginMultiplier(DEFAULT_AGENT_CHAT_MARGIN_MULTIPLIER);
    service = buildService({
      OPENAI_API_KEY: 'openai-key',
      TYPESAFE_API_KEY: 'typesafe-key',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    setRuntimeMarginMultiplier(DEFAULT_GENERATION_MARGIN_MULTIPLIER);
    setRuntimeAgentChatMarginMultiplier(DEFAULT_AGENT_CHAT_MARGIN_MULTIPLIER);
  });

  describe('getSingleton', () => {
    it('returns the existing singleton row without creating', async () => {
      const row = {
        id: 'ps-1',
        key: PLATFORM_SETTING_KEY,
        marginMultiplierAgentChat: 1.7,
        marginMultiplierGeneration: 3.4,
      };
      const findOne = vi
        .spyOn(service, 'findOne')
        .mockResolvedValue(row as never);
      const create = vi.spyOn(service, 'create');

      await expect(service.getSingleton()).resolves.toBe(row);
      expect(findOne).toHaveBeenCalledWith({
        isDeleted: false,
        key: PLATFORM_SETTING_KEY,
      });
      expect(create).not.toHaveBeenCalled();
    });

    it('creates the singleton with defaults on first access', async () => {
      const created = {
        id: 'ps-1',
        key: PLATFORM_SETTING_KEY,
        marginMultiplierAgentChat: DEFAULT_AGENT_CHAT_MARGIN_MULTIPLIER,
        marginMultiplierGeneration: DEFAULT_GENERATION_MARGIN_MULTIPLIER,
      };
      vi.spyOn(service, 'findOne').mockResolvedValue(null as never);
      const create = vi
        .spyOn(service, 'create')
        .mockResolvedValue(created as never);

      await expect(service.getSingleton()).resolves.toBe(created);
      expect(create).toHaveBeenCalledWith({ key: PLATFORM_SETTING_KEY });
    });

    it('re-fetches the winner row when a concurrent create loses the race', async () => {
      const winner = {
        id: 'ps-1',
        key: PLATFORM_SETTING_KEY,
        marginMultiplierAgentChat: DEFAULT_AGENT_CHAT_MARGIN_MULTIPLIER,
        marginMultiplierGeneration: DEFAULT_GENERATION_MARGIN_MULTIPLIER,
      };
      const findOne = vi
        .spyOn(service, 'findOne')
        .mockResolvedValueOnce(null as never)
        .mockResolvedValueOnce(winner as never);
      vi.spyOn(service, 'create').mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('unique constraint failed', {
          clientVersion: 'test',
          code: 'P2002',
        }),
      );

      await expect(service.getSingleton()).resolves.toBe(winner);
      expect(findOne).toHaveBeenCalledTimes(2);
    });

    it('throws when a non-unique create failure occurs', async () => {
      vi.spyOn(service, 'findOne').mockResolvedValue(null as never);
      vi.spyOn(service, 'create').mockRejectedValue(new Error('boom'));

      await expect(service.getSingleton()).rejects.toThrow('boom');
    });

    it('throws when the row is still missing after a unique-key race', async () => {
      vi.spyOn(service, 'findOne').mockResolvedValue(null as never);
      vi.spyOn(service, 'create').mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('unique constraint failed', {
          clientVersion: 'test',
          code: 'P2002',
        }),
      );

      await expect(service.getSingleton()).rejects.toThrow(
        'Failed to initialize platform settings',
      );
    });
  });

  describe('the X account that receives mentions', () => {
    /** Keeps the row, so each test reads what ends up stored. */
    function store(
      row: {
        xMentionCredentialId?: string;
        xMentionOrganizationId?: string;
      } = {},
    ) {
      const stored: Record<string, unknown> = {
        id: 'ps-1',
        key: PLATFORM_SETTING_KEY,
        marginMultiplierAgentChat: 1.7,
        marginMultiplierGeneration: 3.33,
        xMentionCredentialId: null,
        xMentionOrganizationId: null,
        ...row,
      };
      vi.spyOn(service, 'getSingleton').mockImplementation(
        async () => ({ ...stored }) as never,
      );
      vi.spyOn(service, 'patch').mockImplementation(async (_id, data) => {
        Object.assign(stored, data);
        return { ...stored } as never;
      });
      xMentionAccounts.isSelectable.mockImplementation(
        async (organizationId: string, credentialId: string) =>
          organizationId === 'org-own' && credentialId === 'cred-own',
      );
      return stored;
    }

    it("stores the operator's own connected account with its organization", async () => {
      const stored = store();

      await service.updateSingleton(
        { xMentionCredentialId: 'cred-own' },
        'org-own',
      );

      expect(stored).toMatchObject({
        xMentionCredentialId: 'cred-own',
        xMentionOrganizationId: 'org-own',
      });
    });

    it('refuses an account of another organization and stores nothing from the save', async () => {
      const stored = store();

      await expect(
        service.updateSingleton(
          { marginMultiplierGeneration: 4, xMentionCredentialId: 'cred-other' },
          'org-own',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(stored).toMatchObject({
        marginMultiplierGeneration: 3.33,
        xMentionCredentialId: null,
        xMentionOrganizationId: null,
      });
    });

    it.each([
      ['the stored account, resent by a page save', 'cred-own'],
      ['no account', null],
    ])(
      'keeps the stored account when another organization sends %s',
      async (_name, xMentionCredentialId) => {
        const stored = store({
          xMentionCredentialId: 'cred-own',
          xMentionOrganizationId: 'org-own',
        });

        await service.updateSingleton(
          { marginMultiplierGeneration: 4, xMentionCredentialId },
          'org-elsewhere',
        );

        expect(stored).toMatchObject({
          marginMultiplierGeneration: 4,
          xMentionCredentialId: 'cred-own',
          xMentionOrganizationId: 'org-own',
        });
      },
    );
  });

  describe('updateSingleton', () => {
    it('patches the generation multiplier and hydrates its own runtime only', async () => {
      const current = {
        id: 'ps-1',
        key: PLATFORM_SETTING_KEY,
        marginMultiplierAgentChat: 1.7,
        marginMultiplierGeneration: 3.33,
      };
      const updated = { ...current, marginMultiplierGeneration: 4 };
      vi.spyOn(service, 'getSingleton').mockResolvedValue(current as never);
      const patch = vi
        .spyOn(service, 'patch')
        .mockResolvedValue(updated as never);

      const result = await service.updateSingleton(
        {
          marginMultiplierGeneration: 4,
        },
        'org-own',
      );

      expect(patch).toHaveBeenCalledWith('ps-1', {
        marginMultiplierGeneration: 4,
      });
      expect(result).toBe(updated);
      expect(getRuntimeMarginMultiplier()).toBe(4);
      expect(getRuntimeAgentChatMarginMultiplier()).toBe(1.7);
    });

    it('patches the agent-chat multiplier and hydrates its own runtime only', async () => {
      const current = {
        id: 'ps-1',
        key: PLATFORM_SETTING_KEY,
        marginMultiplierAgentChat: 1.7,
        marginMultiplierGeneration: 3.33,
      };
      const updated = { ...current, marginMultiplierAgentChat: 2.1 };
      vi.spyOn(service, 'getSingleton').mockResolvedValue(current as never);
      const patch = vi
        .spyOn(service, 'patch')
        .mockResolvedValue(updated as never);

      const result = await service.updateSingleton(
        {
          marginMultiplierAgentChat: 2.1,
        },
        'org-own',
      );

      expect(patch).toHaveBeenCalledWith('ps-1', {
        marginMultiplierAgentChat: 2.1,
      });
      expect(result).toBe(updated);
      expect(getRuntimeAgentChatMarginMultiplier()).toBe(2.1);
      expect(getRuntimeMarginMultiplier()).toBe(3.33);
    });

    it('announces a margin change to the other API tasks', async () => {
      const current = {
        id: 'ps-1',
        key: PLATFORM_SETTING_KEY,
        marginMultiplierAgentChat: 1.7,
        marginMultiplierGeneration: 3.33,
      };
      vi.spyOn(service, 'getSingleton').mockResolvedValue(current as never);
      vi.spyOn(service, 'patch').mockResolvedValue({
        ...current,
        marginMultiplierGeneration: 4,
      } as never);

      await service.updateSingleton(
        { marginMultiplierGeneration: 4 },
        'org-own',
      );

      expect(redisService.publish).toHaveBeenCalledWith(
        PLATFORM_MARGIN_UPDATED_CHANNEL,
        expect.objectContaining({ updatedAt: expect.any(String) }),
      );
    });

    it('does not announce a save that leaves the margin alone', async () => {
      const current = {
        id: 'ps-1',
        key: PLATFORM_SETTING_KEY,
        marginInputMode: 'MARGIN',
        marginMultiplierAgentChat: 1.7,
        marginMultiplierGeneration: 3.33,
      };
      vi.spyOn(service, 'getSingleton').mockResolvedValue(current as never);
      vi.spyOn(service, 'patch').mockResolvedValue({
        ...current,
        marginInputMode: 'MARKUP',
      } as never);

      await service.updateSingleton(
        { marginInputMode: 'MARKUP' as never },
        'org-own',
      );

      expect(redisService.publish).not.toHaveBeenCalled();
    });

    it('patches the margin input mode', async () => {
      const current = {
        id: 'ps-1',
        key: PLATFORM_SETTING_KEY,
        marginInputMode: 'MARGIN',
        marginMultiplierAgentChat: 1.7,
        marginMultiplierGeneration: 3.33,
      };
      vi.spyOn(service, 'getSingleton').mockResolvedValue(current as never);
      const patch = vi.spyOn(service, 'patch').mockResolvedValue({
        ...current,
        marginInputMode: 'MARKUP',
      } as never);

      await service.updateSingleton({ marginInputMode: 'MARKUP' }, 'org-own');

      expect(patch).toHaveBeenCalledWith('ps-1', {
        marginInputMode: 'MARKUP',
      });
    });

    it('never patches the singleton key even if one is smuggled in', async () => {
      const current = {
        id: 'ps-1',
        key: PLATFORM_SETTING_KEY,
        marginMultiplierAgentChat: 1.7,
        marginMultiplierGeneration: 1,
      };
      vi.spyOn(service, 'getSingleton').mockResolvedValue(current as never);
      const patch = vi.spyOn(service, 'patch').mockResolvedValue({
        ...current,
        marginMultiplierGeneration: 2,
      } as never);

      await service.updateSingleton(
        {
          key: 'rogue',
          marginMultiplierGeneration: 2,
        } as never,
        'org-own',
      );

      expect(patch).toHaveBeenCalledWith('ps-1', {
        marginMultiplierGeneration: 2,
      });
    });

    it('patches the typed-decision provider an operator selected', async () => {
      const current = {
        id: 'ps-1',
        key: PLATFORM_SETTING_KEY,
        marginMultiplierAgentChat: 1.7,
        marginMultiplierGeneration: 1,
        typedDecisionProvider: 'none',
      };
      vi.spyOn(service, 'getSingleton').mockResolvedValue(current as never);
      const patch = vi.spyOn(service, 'patch').mockResolvedValue({
        ...current,
        typedDecisionProvider: 'jev',
      } as never);

      await service.updateSingleton(
        { typedDecisionProvider: 'jev' },
        'org-own',
      );

      expect(patch).toHaveBeenCalledWith('ps-1', {
        typedDecisionProvider: 'jev',
      });
    });

    it('rejects a provider this deployment has no credential for', async () => {
      const keyless = buildService();
      const getSingleton = vi.spyOn(keyless, 'getSingleton');
      const patch = vi.spyOn(keyless, 'patch');

      await expect(
        keyless.updateSingleton({ typedDecisionProvider: 'jev' }, 'org-own'),
      ).rejects.toThrow('TYPESAFE_API_KEY');

      expect(getSingleton).not.toHaveBeenCalled();
      expect(patch).not.toHaveBeenCalled();
    });

    it('always accepts turning typed decisions off', async () => {
      const keyless = buildService();
      const current = {
        id: 'ps-1',
        key: PLATFORM_SETTING_KEY,
        marginMultiplierAgentChat: 1.7,
        marginMultiplierGeneration: 1,
        typedDecisionProvider: 'jev',
      };
      vi.spyOn(keyless, 'getSingleton').mockResolvedValue(current as never);
      const patch = vi.spyOn(keyless, 'patch').mockResolvedValue({
        ...current,
        typedDecisionProvider: 'none',
      } as never);

      await keyless.updateSingleton(
        { typedDecisionProvider: 'none' },
        'org-own',
      );

      expect(patch).toHaveBeenCalledWith('ps-1', {
        typedDecisionProvider: 'none',
      });
    });

    it('short-circuits when no editable fields are provided', async () => {
      const current = {
        id: 'ps-1',
        key: PLATFORM_SETTING_KEY,
        marginMultiplierAgentChat: 1.9,
        marginMultiplierGeneration: 1.5,
      };
      vi.spyOn(service, 'getSingleton').mockResolvedValue(current as never);
      const patch = vi.spyOn(service, 'patch');

      const result = await service.updateSingleton({}, 'org-own');

      expect(result).toBe(current);
      expect(patch).not.toHaveBeenCalled();
      expect(getRuntimeMarginMultiplier()).toBe(1.5);
      expect(getRuntimeAgentChatMarginMultiplier()).toBe(1.9);
    });
  });

  describe('feature switches (#5407)', () => {
    const row = {
      id: 'ps-1',
      isMediaPerceptionEnabled: false,
      key: PLATFORM_SETTING_KEY,
      marginMultiplierAgentChat: 1.7,
      marginMultiplierGeneration: 3.33,
      moderationThresholds: { sexual: 0.4 },
      systemEventsEnabledAt: new Date('2026-09-20T10:00:00.000Z'),
    };

    it('parses the singleton into typed switches over the defaults', async () => {
      vi.spyOn(service, 'getSingleton').mockResolvedValue(row as never);

      await expect(service.getFeatureSettings()).resolves.toEqual({
        ...DEFAULT_PLATFORM_FEATURE_SETTINGS,
        isMediaPerceptionEnabled: false,
        moderationThresholds: { sexual: 0.4 },
        systemEventsEnabledAt: '2026-09-20T10:00:00.000Z',
      });
    });

    it('serves reads from the cache until the TTL passes', async () => {
      vi.useFakeTimers();
      const getSingleton = vi
        .spyOn(service, 'getSingleton')
        .mockResolvedValue(row as never);

      await service.getFeatureSettings();
      await service.getFeatureSettings();
      expect(getSingleton).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(PLATFORM_FEATURE_SETTINGS_CACHE_TTL_MS - 1);
      await service.getFeatureSettings();
      expect(getSingleton).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(1);
      await service.getFeatureSettings();
      expect(getSingleton).toHaveBeenCalledTimes(2);
    });

    it('shares one read between concurrent callers', async () => {
      const getSingleton = vi
        .spyOn(service, 'getSingleton')
        .mockResolvedValue(row as never);

      await Promise.all([
        service.getFeatureSettings(),
        service.getFeatureSettings(),
        service.getFeatureSettings(),
      ]);

      expect(getSingleton).toHaveBeenCalledTimes(1);
    });

    it('replaces the cache on write so this process applies it at once', async () => {
      vi.spyOn(service, 'getSingleton').mockResolvedValue(row as never);
      await service.getFeatureSettings();
      vi.spyOn(service, 'patch').mockResolvedValue({
        ...row,
        isMediaPerceptionEnabled: true,
      } as never);

      await service.updateSingleton(
        { isMediaPerceptionEnabled: true },
        'org-own',
      );

      await expect(service.getFeatureSettings()).resolves.toMatchObject({
        isMediaPerceptionEnabled: true,
      });
    });

    it('returns the saved settings to readers that raced a write', async () => {
      let resolveRead: (value: unknown) => void = () => undefined;
      const getSingleton = vi.spyOn(service, 'getSingleton');
      getSingleton.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRead = resolve;
          }) as never,
      );
      const staleRead = service.getFeatureSettings();

      getSingleton.mockResolvedValue(row as never);
      vi.spyOn(service, 'patch').mockResolvedValue({
        ...row,
        isMediaPerceptionEnabled: true,
      } as never);
      await service.updateSingleton(
        { isMediaPerceptionEnabled: true },
        'org-own',
      );
      resolveRead(row);
      await expect(staleRead).resolves.toMatchObject({
        isMediaPerceptionEnabled: true,
      });

      await expect(service.getFeatureSettings()).resolves.toMatchObject({
        isMediaPerceptionEnabled: true,
      });
    });

    it('keeps the last known switches when a read fails', async () => {
      vi.useFakeTimers();
      vi.spyOn(service, 'getSingleton')
        .mockResolvedValueOnce(row as never)
        .mockRejectedValueOnce(new Error('db down'));

      await service.getFeatureSettings();
      vi.advanceTimersByTime(PLATFORM_FEATURE_SETTINGS_CACHE_TTL_MS);

      await expect(service.getFeatureSettings()).resolves.toMatchObject({
        isMediaPerceptionEnabled: false,
      });
      expect(logger.warn).toHaveBeenCalled();
    });

    it('serves the unresolved profile uncached when nothing was ever read', async () => {
      const getSingleton = vi
        .spyOn(service, 'getSingleton')
        .mockRejectedValueOnce(new Error('db down'))
        .mockResolvedValue({
          ...row,
          isEmailVerificationRequired: false,
        } as never);

      await expect(service.getFeatureSettingsState()).resolves.toEqual({
        isResolved: false,
        settings: UNRESOLVED_PLATFORM_FEATURE_SETTINGS,
      });
      // The database recovered: the next call reads it instead of serving a
      // cached guess for the rest of the TTL.
      await expect(service.getFeatureSettingsState()).resolves.toMatchObject({
        isResolved: true,
        settings: { isEmailVerificationRequired: false },
      });
      expect(getSingleton).toHaveBeenCalledTimes(2);
    });

    it('stays resolved on the last known switches when a later read fails', async () => {
      vi.useFakeTimers();
      vi.spyOn(service, 'getSingleton')
        .mockResolvedValueOnce({ ...row, flags: { studio: false } } as never)
        .mockRejectedValueOnce(new Error('db down'));

      await service.getFeatureSettingsState();
      vi.advanceTimersByTime(PLATFORM_FEATURE_SETTINGS_CACHE_TTL_MS);

      await expect(service.getFeatureSettingsState()).resolves.toMatchObject({
        isResolved: true,
        settings: { flags: { studio: false }, isMediaPerceptionEnabled: false },
      });
    });

    it('warms the switches cache on boot', async () => {
      const getSingleton = vi
        .spyOn(service, 'getSingleton')
        .mockResolvedValue(row as never);

      await service.onModuleInit();
      await expect(service.getFeatureSettings()).resolves.toMatchObject({
        isMediaPerceptionEnabled: false,
      });
      expect(getSingleton).toHaveBeenCalledTimes(1);
    });

    it('patches switches, stores the recording start as a date and clears an empty model', async () => {
      vi.spyOn(service, 'getSingleton').mockResolvedValue(row as never);
      const patch = vi.spyOn(service, 'patch').mockResolvedValue(row as never);

      await service.updateSingleton(
        {
          isEmailVerificationRequired: true,
          mediaPerceptionVisionModel: '  ',
          moderationMode: 'live',
          moderationThresholds: { violence: 0.6 },
          systemEventsEnabledAt: '2026-09-28T08:00:00.000Z',
          taskRoutingMinConfidence: 0.7,
        },
        'org-own',
      );

      expect(patch).toHaveBeenCalledWith('ps-1', {
        isEmailVerificationRequired: true,
        mediaPerceptionVisionModel: null,
        moderationMode: 'live',
        moderationThresholds: { violence: 0.6 },
        systemEventsEnabledAt: new Date('2026-09-28T08:00:00.000Z'),
        taskRoutingMinConfidence: 0.7,
      });
    });

    it('merges a flag patch atomically in the database (#5468)', async () => {
      const saved = { ...row, flags: { analytics: false, studio: false } };
      vi.spyOn(service, 'getSingleton')
        .mockResolvedValueOnce(row as never)
        .mockResolvedValueOnce(saved as never);
      const patch = vi.spyOn(service, 'patch');

      await expect(
        service.updateSingleton({ flags: { studio: false } }, 'org-own'),
      ).resolves.toBe(saved);

      // One jsonb `||` statement, never a read-modify-write of the whole map:
      // a concurrent save of another flag is not overwritten.
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      const [sql, ...values] = prisma.$executeRaw.mock.calls[0] ?? [];
      expect((sql as TemplateStringsArray).join('?')).toContain(
        '"flags" = COALESCE("flags", \'{}\'::jsonb) || ?::jsonb',
      );
      expect(values).toEqual(['{"studio":false}', 'ps-1']);
      expect(patch).not.toHaveBeenCalled();
      // The API reads the flags in effect; Studio off leaves the other apps on.
      await expect(service.getFeatureSettings()).resolves.toMatchObject({
        flags: {
          ...DEFAULT_PLATFORM_FLAGS,
          analytics: false,
          studio: false,
        },
      });
    });

    it('saves other settings alongside a flag patch', async () => {
      vi.spyOn(service, 'getSingleton').mockResolvedValue(row as never);
      const patch = vi.spyOn(service, 'patch').mockResolvedValue(row as never);

      await service.updateSingleton(
        {
          flags: { agent: false },
          moderationMode: 'live',
        },
        'org-own',
      );

      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      expect(patch).toHaveBeenCalledWith('ps-1', { moderationMode: 'live' });
    });

    it('turns system-event recording off with null', async () => {
      vi.spyOn(service, 'getSingleton').mockResolvedValue(row as never);
      const patch = vi.spyOn(service, 'patch').mockResolvedValue(row as never);

      await service.updateSingleton({ systemEventsEnabledAt: null }, 'org-own');

      expect(patch).toHaveBeenCalledWith('ps-1', {
        systemEventsEnabledAt: null,
      });
    });

    it('never writes null into a non-nullable switch', async () => {
      vi.spyOn(service, 'getSingleton').mockResolvedValue(row as never);
      const patch = vi.spyOn(service, 'patch');

      await service.updateSingleton(
        {
          isMediaPerceptionEnabled: null,
        } as never,
        'org-own',
      );

      expect(patch).not.toHaveBeenCalled();
    });

    it('rejects OpenAI moderation without an OpenAI key', async () => {
      const keyless = buildService();
      const patch = vi.spyOn(keyless, 'patch');

      await expect(
        keyless.updateSingleton({ moderationProvider: 'openai' }, 'org-own'),
      ).rejects.toThrow('OPENAI_API_KEY');
      expect(patch).not.toHaveBeenCalled();
    });

    it('always accepts turning moderation off', async () => {
      const keyless = buildService();
      vi.spyOn(keyless, 'getSingleton').mockResolvedValue(row as never);
      const patch = vi.spyOn(keyless, 'patch').mockResolvedValue(row as never);

      await keyless.updateSingleton({ moderationProvider: 'none' }, 'org-own');

      expect(patch).toHaveBeenCalledWith('ps-1', {
        moderationProvider: 'none',
      });
    });
  });

  describe('brand vision models (#6727)', () => {
    const row = {
      brandVisionDetectModelKey: 'acme/owl',
      brandVisionOcrModelKey: 'acme/florence',
      id: 'ps-1',
      key: PLATFORM_SETTING_KEY,
      marginMultiplierAgentChat: 1.7,
      marginMultiplierGeneration: 3.33,
    };
    const option = {
      externalId: 'acme/other:abc123',
      key: 'acme/other',
      label: 'Other',
      pricingType: 'per-second',
      providerCostUsd: 0.001,
    };

    beforeEach(() => {
      vi.spyOn(service, 'getSingleton').mockResolvedValue(row as never);
    });

    it('defaults both selections to the registered catalog rows and the switch to off', () => {
      expect(DEFAULT_PLATFORM_FEATURE_SETTINGS).toMatchObject({
        brandVisionDetectModelKey: 'adirik/owlvit-base-patch32',
        brandVisionOcrModelKey: 'lucataco/florence-2-large',
        isBrandVisualAnalysisEnabled: false,
      });
    });

    it('stores a selected catalog model after resolving it for its job', async () => {
      brandVisionModels.resolve.mockResolvedValue(option);
      const patch = vi.spyOn(service, 'patch').mockResolvedValue(row as never);

      await service.updateSingleton(
        { brandVisionOcrModelKey: ' acme/other ' },
        'org-own',
      );

      expect(brandVisionModels.resolve).toHaveBeenCalledWith(
        'ocr',
        'acme/other',
      );
      expect(patch).toHaveBeenCalledWith('ps-1', {
        brandVisionOcrModelKey: 'acme/other',
      });
    });

    it('resolves the detector selection against the detection job', async () => {
      brandVisionModels.resolve.mockResolvedValue(option);
      vi.spyOn(service, 'patch').mockResolvedValue(row as never);

      await service.updateSingleton(
        {
          brandVisionDetectModelKey: 'acme/other',
        },
        'org-own',
      );

      expect(brandVisionModels.resolve).toHaveBeenCalledWith(
        'detect',
        'acme/other',
      );
    });

    it('refuses a key that is not a usable catalog model for the job', async () => {
      brandVisionModels.resolve.mockResolvedValue(null);
      const patch = vi.spyOn(service, 'patch');

      await expect(
        service.updateSingleton(
          { brandVisionOcrModelKey: 'acme/unknown' },
          'org-own',
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.updateSingleton(
          { brandVisionOcrModelKey: 'acme/unknown' },
          'org-own',
        ),
      ).rejects.toThrow('brand-ocr');
      expect(patch).not.toHaveBeenCalled();
    });

    it('clears a selection with null or an empty key without a catalog lookup', async () => {
      const patch = vi.spyOn(service, 'patch').mockResolvedValue(row as never);

      await service.updateSingleton(
        {
          brandVisionDetectModelKey: null,
          brandVisionOcrModelKey: '  ',
        },
        'org-own',
      );

      expect(brandVisionModels.resolve).not.toHaveBeenCalled();
      expect(patch).toHaveBeenCalledWith('ps-1', {
        brandVisionDetectModelKey: null,
        brandVisionOcrModelKey: null,
      });
    });

    it('does not block a save that leaves a stored selection as it is', async () => {
      brandVisionModels.resolve.mockResolvedValue(null);
      const patch = vi.spyOn(service, 'patch').mockResolvedValue(row as never);

      await service.updateSingleton(
        {
          brandVisionOcrModelKey: 'acme/florence',
          isBrandVisualAnalysisEnabled: true,
        },
        'org-own',
      );

      expect(brandVisionModels.resolve).not.toHaveBeenCalled();
      expect(patch).toHaveBeenCalledWith('ps-1', {
        brandVisionOcrModelKey: 'acme/florence',
        isBrandVisualAnalysisEnabled: true,
      });
    });

    it('round-trips a saved selection through the feature settings', async () => {
      brandVisionModels.resolve.mockResolvedValue(option);
      const saved = { ...row, brandVisionOcrModelKey: 'acme/other' };
      vi.spyOn(service, 'patch').mockResolvedValue(saved as never);

      await service.updateSingleton(
        { brandVisionOcrModelKey: 'acme/other' },
        'org-own',
      );

      await expect(service.getFeatureSettings()).resolves.toMatchObject({
        brandVisionDetectModelKey: 'acme/owl',
        brandVisionOcrModelKey: 'acme/other',
      });
    });
  });

  describe('updateFeaturedWorkflowIds (#5511)', () => {
    const pinnedRow = {
      featuredWorkflowIds: ['wf-a', 'wf-b'],
      id: 'ps-1',
      key: PLATFORM_SETTING_KEY,
    };

    it('writes the resolved pins only while the column still holds what was read', async () => {
      vi.spyOn(service, 'getSingleton')
        .mockResolvedValueOnce(pinnedRow as never)
        .mockResolvedValueOnce({
          ...pinnedRow,
          featuredWorkflowIds: ['wf-b', 'wf-a', 'wf-c'],
        } as never);
      prisma.platformSetting.updateMany.mockResolvedValue({ count: 1 });
      const resolveNext = vi.fn(async (current: readonly string[]) => [
        ...[...current].reverse(),
        'wf-c',
      ]);

      await expect(
        service.updateFeaturedWorkflowIds(resolveNext),
      ).resolves.toEqual(['wf-b', 'wf-a', 'wf-c']);

      expect(resolveNext).toHaveBeenCalledWith(['wf-a', 'wf-b']);
      expect(prisma.platformSetting.updateMany).toHaveBeenCalledWith({
        data: { featuredWorkflowIds: ['wf-b', 'wf-a', 'wf-c'] },
        where: {
          featuredWorkflowIds: { equals: ['wf-a', 'wf-b'] },
          id: 'ps-1',
          isDeleted: false,
        },
      });
      await expect(service.getFeatureSettings()).resolves.toMatchObject({
        featuredWorkflowIds: ['wf-b', 'wf-a', 'wf-c'],
      });
    });

    it('refuses with a conflict when another operator changed the pins meanwhile', async () => {
      vi.spyOn(service, 'getSingleton').mockResolvedValue(pinnedRow as never);
      prisma.platformSetting.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.updateFeaturedWorkflowIds(async () => ['wf-a']),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('never writes when the resolver refuses the change', async () => {
      vi.spyOn(service, 'getSingleton').mockResolvedValue(pinnedRow as never);

      await expect(
        service.updateFeaturedWorkflowIds(async () => {
          throw new BadRequestException('not eligible');
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.platformSetting.updateMany).not.toHaveBeenCalled();
    });

    it('stores a normalized list: trimmed, unique and capped', async () => {
      vi.spyOn(service, 'getSingleton').mockResolvedValue(pinnedRow as never);
      prisma.platformSetting.updateMany.mockResolvedValue({ count: 1 });

      await service.updateFeaturedWorkflowIds(async () => [
        ' wf-a ',
        'wf-a',
        '',
        ...Array.from(
          { length: FEATURED_WORKFLOW_LIMIT + 2 },
          (_, index) => `wf-${index}`,
        ),
      ]);

      const [call] = prisma.platformSetting.updateMany.mock.calls[0] ?? [];
      const stored = (call as { data: { featuredWorkflowIds: string[] } }).data
        .featuredWorkflowIds;
      expect(stored[0]).toBe('wf-a');
      expect(new Set(stored).size).toBe(stored.length);
      expect(stored).toHaveLength(FEATURED_WORKFLOW_LIMIT);
    });
  });

  describe('onModuleInit', () => {
    it('hydrates both pricing runtimes from the persisted multipliers', async () => {
      vi.spyOn(service, 'getSingleton').mockResolvedValue({
        marginMultiplierAgentChat: 2.2,
        marginMultiplierGeneration: 1.3,
      } as never);

      await service.onModuleInit();

      expect(getRuntimeMarginMultiplier()).toBe(1.3);
      expect(getRuntimeAgentChatMarginMultiplier()).toBe(2.2);
    });

    it('re-reads the margin when another task announces a change', async () => {
      const getSingleton = vi.spyOn(service, 'getSingleton');
      getSingleton.mockResolvedValueOnce({
        marginMultiplierAgentChat: 2.2,
        marginMultiplierGeneration: 1.3,
      } as never);
      await service.onModuleInit();
      expect(redisService.subscribe).toHaveBeenCalledWith(
        PLATFORM_MARGIN_UPDATED_CHANNEL,
        expect.any(Function),
      );
      const announce = redisService.subscribe.mock.calls[0][1] as () => void;

      getSingleton.mockResolvedValueOnce({
        marginMultiplierAgentChat: 2.5,
        marginMultiplierGeneration: 1.9,
      } as never);
      announce();
      await vi.waitFor(() => expect(getRuntimeMarginMultiplier()).toBe(1.9));
      expect(getRuntimeAgentChatMarginMultiplier()).toBe(2.5);
    });

    it('keeps the last margin when the announced re-read fails', async () => {
      const getSingleton = vi.spyOn(service, 'getSingleton');
      getSingleton.mockResolvedValueOnce({
        marginMultiplierAgentChat: 2.2,
        marginMultiplierGeneration: 1.3,
      } as never);
      await service.onModuleInit();
      const announce = redisService.subscribe.mock.calls[0][1] as () => void;

      getSingleton.mockRejectedValueOnce(new Error('db down'));
      announce();
      await vi.waitFor(() => expect(logger.warn).toHaveBeenCalled());
      expect(getRuntimeMarginMultiplier()).toBe(1.3);
    });

    it('still boots when the subscription fails', async () => {
      vi.spyOn(service, 'getSingleton').mockResolvedValue({
        marginMultiplierAgentChat: 2.2,
        marginMultiplierGeneration: 1.3,
      } as never);
      redisService.subscribe.mockRejectedValueOnce(new Error('no redis'));

      await expect(service.onModuleInit()).resolves.toBeUndefined();
      expect(getRuntimeMarginMultiplier()).toBe(1.3);
    });

    it('does not throw and keeps both defaults when hydration fails', async () => {
      vi.spyOn(service, 'getSingleton').mockRejectedValue(new Error('db down'));

      await expect(service.onModuleInit()).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalled();
      expect(getRuntimeMarginMultiplier()).toBe(
        DEFAULT_GENERATION_MARGIN_MULTIPLIER,
      );
      expect(getRuntimeAgentChatMarginMultiplier()).toBe(
        DEFAULT_AGENT_CHAT_MARGIN_MULTIPLIER,
      );
    });

    it('reads the persisted margins again after the boot read failed', async () => {
      vi.useFakeTimers();
      try {
        const getSingleton = vi.spyOn(service, 'getSingleton');
        getSingleton.mockRejectedValueOnce(new Error('pool timeout'));
        getSingleton.mockResolvedValueOnce({
          marginMultiplierAgentChat: 2.4,
          marginMultiplierGeneration: 1.7,
        } as never);

        await service.onModuleInit();
        expect(getRuntimeMarginMultiplier()).toBe(
          DEFAULT_GENERATION_MARGIN_MULTIPLIER,
        );

        await vi.advanceTimersByTimeAsync(5_000);

        expect(getRuntimeMarginMultiplier()).toBe(1.7);
        expect(getRuntimeAgentChatMarginMultiplier()).toBe(2.4);
      } finally {
        vi.useRealTimers();
      }
    });

    it('stops retrying the boot read after three failed attempts', async () => {
      vi.useFakeTimers();
      try {
        const getSingleton = vi
          .spyOn(service, 'getSingleton')
          .mockRejectedValue(new Error('db down'));

        await service.onModuleInit();
        await vi.advanceTimersByTimeAsync(10 * 60_000);

        expect(getSingleton).toHaveBeenCalledTimes(4);
        expect(getRuntimeMarginMultiplier()).toBe(
          DEFAULT_GENERATION_MARGIN_MULTIPLIER,
        );
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
