import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/config')>();

  return {
    ...actual,
    isCloudDeployment: vi.fn(() => false),
  };
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { BaseService } from '@api/shared/services/base/base.service';
import { isCloudDeployment } from '@genfeedai/config';
import { ModelLifecycle } from '@genfeedai/contracts';
import {
  LOWEST_COST_AGENT_CHAT_MODEL_KEY,
  LOWEST_COST_IMAGE_MODEL_KEY,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import { Prisma } from '@genfeedai/prisma';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { assertTenantScopedQuery } from '@libs/prisma/tenant-guard';
import type { ModuleRef } from '@nestjs/core';

function makePrismaError(code: string): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('test database failure', {
    clientVersion: 'test',
    code,
  });
}

type ModelRow = {
  id: string;
  isActive?: boolean;
  isProviderVariant?: boolean;
  isPublic?: boolean;
  key: string;
  lifecycle?: string;
  organizationId?: string | null;
};

function modelRow(id: string, key: string, extra: Partial<ModelRow> = {}) {
  return {
    id,
    isActive: true,
    isProviderVariant: false,
    isPublic: true,
    key,
    lifecycle: ModelLifecycle.AVAILABLE,
    organizationId: null,
    ...extra,
  };
}

function makeService(
  nodeEnv = 'test',
  configGet?: ReturnType<typeof vi.fn>,
  models: ModelRow[] = [],
  organizationFindFirst: ReturnType<typeof vi.fn> = vi
    .fn()
    .mockResolvedValue({ id: 'org_1' }),
  storedOverrides: {
    disabledModelKeys: string[];
    enabledModelKeys: string[];
  } | null = null,
) {
  const resolvedConfigGet =
    configGet ??
    vi.fn((key: string) => (key === 'NODE_ENV' ? nodeEnv : undefined));
  const prisma = {
    model: { findMany: vi.fn().mockResolvedValue(models) },
    organization: { findFirst: organizationFindFirst },
    organizationSetting: {
      findFirst: vi.fn().mockResolvedValue(storedOverrides),
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const service = new OrganizationSettingsService(
    prisma as never,
    {
      debug: () => undefined,
      error: () => undefined,
      log: () => undefined,
      warn: () => undefined,
    } as unknown as LoggerService,
    { get: () => undefined } as unknown as ModuleRef,
    { get: resolvedConfigGet } as unknown as ConfigService,
  );
  return Object.assign(service, { testPrisma: prisma });
}

afterEach(() => {
  vi.mocked(isCloudDeployment).mockReturnValue(false);
});

describe('OrganizationSettingsService system workflow bootstrap', () => {
  it('no longer clones system workflows on organization settings create (#2176)', () => {
    const source = readFileSync(
      resolve(__dirname, 'organization-settings.service.ts'),
      'utf8',
    );

    expect(source).not.toContain('provisionDefaultWorkflows');
    expect(source).not.toContain('WorkflowTemplateSeederService');
    expect(source).not.toContain('ensureDailyTrendsDigestWorkflow');
    expect(source).not.toContain('process.env.NODE_ENV');
  });

  it('constructs without requiring the workflow seeder', () => {
    expect(makeService()).toBeInstanceOf(OrganizationSettingsService);
  });
});

describe('OrganizationSettings Fastlane column compatibility', () => {
  it('does not select the retired isFastlaneEnabled column', () => {
    const schema = readFileSync(
      resolve(
        __dirname,
        '../../../../../../../packages/prisma/prisma/schema.prisma',
      ),
      'utf8',
    );
    const start = schema.indexOf('model OrganizationSetting ');
    const rest = schema.slice(start);
    const end = rest.indexOf('\nmodel ', 1);
    const model = rest.slice(0, end === -1 ? undefined : end);
    expect(model).toContain('model OrganizationSetting');
    expect(model).not.toContain('isFastlaneEnabled');
    expect(
      readFileSync(
        resolve(
          __dirname,
          '../../../../../../../packages/prisma/prisma/migrations/20260929120000_drop_retired_fastlane_setting/migration.sql',
        ),
        'utf8',
      ),
    ).toContain('DROP COLUMN IF EXISTS "isFastlaneEnabled"');
  });
});

const CATALOG: ModelRow[] = [
  modelRow('m_veo3', 'google/veo-3'),
  modelRow('m_veo4', 'google/veo-4', {
    lifecycle: ModelLifecycle.RECOMMENDED,
  }),
  modelRow('m_legacy', 'google/veo-2', { lifecycle: ModelLifecycle.LEGACY }),
  modelRow('m_hidden', 'heygen/avatar-engine', { isPublic: false }),
  modelRow('m_own', 'genfeedai/org-1/face', {
    isPublic: false,
    organizationId: 'org_1',
  }),
];

describe('OrganizationSettingsService.resolveEnabledModelIds', () => {
  it('returns the catalog and own models when the organization changed nothing', async () => {
    const service = makeService('test', undefined, CATALOG);

    await expect(
      service.resolveEnabledModelIds('org_1', null),
    ).resolves.toEqual(['m_veo3', 'm_veo4', 'm_own']);
  });

  it('drops turned-off models and adds turned-on ones from the stored overrides', async () => {
    const service = makeService('test', undefined, CATALOG, undefined, {
      disabledModelKeys: ['google/veo-4'],
      enabledModelKeys: ['google/veo-2'],
    });

    await expect(service.resolveEnabledModelIds('org_1')).resolves.toEqual([
      'm_veo3',
      'm_legacy',
      'm_own',
    ]);
    expect(
      service.testPrisma.organizationSetting.findFirst,
    ).toHaveBeenCalledWith({
      select: { disabledModelKeys: true, enabledModelKeys: true },
      where: { organizationId: 'org_1' },
    });
  });

  it('reads only live, non-variant, non-retired platform and own rows', async () => {
    const service = makeService('test', undefined, CATALOG);

    await service.resolveEnabledModelIds('org_1', null);

    expect(service.testPrisma.model.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          isActive: true,
          isDeleted: false,
          isProviderVariant: false,
          lifecycle: { not: ModelLifecycle.RETIRED },
          OR: [{ organizationId: null }, { organizationId: 'org_1' }],
        },
      }),
    );
  });
});

describe('OrganizationSettingsService.applyModelChanges', () => {
  const setting = {
    disabledModelKeys: [],
    enabledModelKeys: [],
    organizationId: 'org_1',
  };

  it.each([
    [
      'turning a catalog model off records an opt-out',
      [{ isEnabled: false, modelKey: 'google/veo-4' }],
      {
        disabledModelKeys: ['google/veo-4'],
        enabledModelIds: ['m_veo3', 'm_own'],
        enabledModelKeys: [],
      },
    ],
    [
      'turning a hidden model on records an opt-in',
      [{ isEnabled: true, modelKey: 'heygen/avatar-engine' }],
      {
        disabledModelKeys: [],
        enabledModelIds: ['m_veo3', 'm_veo4', 'm_hidden', 'm_own'],
        enabledModelKeys: ['heygen/avatar-engine'],
      },
    ],
  ])('%s', async (_label, changes, expected) => {
    const service = makeService('test', undefined, CATALOG);

    await expect(service.applyModelChanges(setting, changes)).resolves.toEqual(
      expected,
    );
  });

  it.each([
    ['a retired model (not loaded as a candidate)', 'google/veo-1'],
    ["another organization's model", 'genfeedai/org-2/face'],
    ['an unknown key', 'nobody/nothing'],
  ])('refuses %s', async (_label, modelKey) => {
    const service = makeService('test', undefined, [
      ...CATALOG,
      modelRow('m_other', 'genfeedai/org-2/face', {
        isPublic: false,
        organizationId: 'org_2',
      }),
    ]);
    // The query already leaves retired rows out; the rule refuses the rest.
    await expect(
      service.applyModelChanges(setting, [{ isEnabled: true, modelKey }]),
    ).rejects.toThrow(`Model "${modelKey}" is not available`);
  });

  it('refuses to turn the last model off', async () => {
    const service = makeService('test', undefined, [
      modelRow('m_veo3', 'google/veo-3'),
    ]);

    await expect(
      service.applyModelChanges(setting, [
        { isEnabled: false, modelKey: 'google/veo-3' },
      ]),
    ).rejects.toThrow(
      'At least one model must remain enabled for the organization',
    );
  });
});

describe('OrganizationSettingsService.prepareModelSave', () => {
  const setting = {
    disabledModelKeys: ['google/veo-4'],
    enabledModelKeys: [],
    organizationId: 'org_1',
  } as never;

  it('keeps the stored overrides when the save changes no model', async () => {
    const service = makeService('test', undefined, CATALOG);

    await expect(service.prepareModelSave(setting)).resolves.toEqual({
      enabledModelIds: ['m_veo3', 'm_own'],
      overrides: null,
    });
  });

  it('returns the new overrides and the enabled set they produce', async () => {
    const service = makeService('test', undefined, CATALOG);

    await expect(
      service.prepareModelSave(setting, [
        { isEnabled: true, modelKey: 'google/veo-4' },
      ]),
    ).resolves.toEqual({
      enabledModelIds: ['m_veo3', 'm_veo4', 'm_own'],
      overrides: { disabledModelKeys: [], enabledModelKeys: [] },
    });
  });
});

describe('OrganizationSettingsService.patchWithModelOverrides', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [
      'writes the overrides after the patch',
      { disabledModelKeys: ['a/b'], enabledModelKeys: [] },
      1,
    ],
    ['writes nothing more without overrides', null, 0],
  ])('%s', async (_label, overrides, updates) => {
    const service = makeService();
    vi.spyOn(BaseService.prototype, 'patch').mockResolvedValue({
      id: 'set_1',
      organizationId: 'org_1',
    } as never);

    const result = await service.patchWithModelOverrides(
      'set_1',
      { isWatermarkEnabled: true },
      overrides,
    );

    expect(service.testPrisma.organizationSetting.update).toHaveBeenCalledTimes(
      updates,
    );
    expect(result).toEqual({
      id: 'set_1',
      organizationId: 'org_1',
      ...overrides,
    });
  });
});

describe('OrganizationSettingsService.ensureForOrganization', () => {
  const PLATFORM: ModelRow[] = [
    modelRow('chat', LOWEST_COST_AGENT_CHAT_MODEL_KEY),
    modelRow('image', LOWEST_COST_IMAGE_MODEL_KEY),
    modelRow('edit', MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5),
    modelRow('avatar-iv', MODEL_KEYS.HEYGEN_AVATAR_IV),
    modelRow('avatar-v', MODEL_KEYS.HEYGEN_AVATAR_V),
    modelRow('premium', 'google/veo-4'),
    modelRow('legacy', 'google/veo-2', { lifecycle: ModelLifecycle.LEGACY }),
  ];

  it('rejects a missing or soft-deleted organization before reading or creating settings', async () => {
    const findActiveOrganization = vi.fn().mockResolvedValue(null);
    const service = makeService('test', undefined, [], findActiveOrganization);
    const findOne = vi.spyOn(service, 'findOne');
    const create = vi.spyOn(service, 'create');

    const failure = await service
      .ensureForOrganization('org_deleted')
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(NotFoundException);
    expect(findActiveOrganization).toHaveBeenCalledWith({
      select: { id: true },
      where: { id: 'org_deleted', isDeleted: false },
    });
    expect(findOne).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('returns existing settings without creating a row', async () => {
    const service = makeService();
    const existing = { disabledModelKeys: ['a/b'], id: 'set_1' };
    const findOne = vi
      .spyOn(service, 'findOne')
      .mockResolvedValue(existing as never);
    const create = vi.spyOn(service, 'create');

    const result = await service.ensureForOrganization('org_1');

    expect(result).toBe(existing);
    expect(findOne).toHaveBeenCalledWith({ organizationId: 'org_1' }, [], {});
    expect(create).not.toHaveBeenCalled();
    expect(
      service.testPrisma.organizationSetting.update,
    ).not.toHaveBeenCalled();
  });

  it('creates once outside production and turns off every catalog model except the lowest-cost set', async () => {
    const service = makeService('test', undefined, PLATFORM);
    const created = { id: 'set_new', organizationId: 'org_1' };
    const findOne = vi.spyOn(service, 'findOne').mockResolvedValue(null);
    const create = vi
      .spyOn(service, 'create')
      .mockResolvedValue(created as never);

    const result = await service.ensureForOrganization('org_1');

    expect(findOne).toHaveBeenCalledWith({ organizationId: 'org_1' }, [], {});
    expect(create).toHaveBeenCalledWith({
      brandsLimit: 0,
      isAutoEvaluateEnabled: false,
      isBrandVisionChecksEnabled: false,
      isBreakoutAutoPublishEnabled: false,
      isBreakoutRepurposeDraftsEnabled: false,
      isBreakoutResponsesEnabled: false,
      isGenerateArticlesEnabled: false,
      isGenerateImagesEnabled: true,
      isGenerateMusicEnabled: true,
      isGenerateVideosEnabled: true,
      isMcpApprovalRequired: false,
      isNotificationsDiscordEnabled: false,
      isNotificationsEmailEnabled: true,
      isNotificationsTelegramEnabled: false,
      isVerifyIngredientEnabled: true,
      isVerifyScriptEnabled: true,
      isVerifyVideoEnabled: true,
      isVoiceControlEnabled: false,
      isWatermarkEnabled: true,
      isWebhookEnabled: false,
      isWhitelabelEnabled: false,
      organizationId: 'org_1',
      seatsLimit: 1,
      timezone: 'UTC',
    });
    expect(create).toHaveBeenCalledOnce();
    // Avatar IV and the editing model stay on; Avatar V and the premium model
    // are turned off; a legacy model is outside the catalog already.
    const disabledModelKeys = [
      MODEL_KEYS.HEYGEN_AVATAR_V,
      'google/veo-4',
    ].sort();
    expect(service.testPrisma.organizationSetting.update).toHaveBeenCalledWith({
      data: { disabledModelKeys },
      where: { id: 'set_new', organizationId: 'org_1' },
    });
    expect(result).toEqual({ ...created, disabledModelKeys });
  });

  it('proves the request tenant on the platform catalog read a new organization makes', async () => {
    const service = makeService('test', undefined, PLATFORM);
    vi.spyOn(service, 'findOne').mockResolvedValue(null);
    vi.spyOn(service, 'create').mockResolvedValue({
      id: 'set_new',
      organizationId: 'org_new',
    } as never);

    await runWithTenantContext({ organizationId: 'org_creator' }, () =>
      service.ensureForOrganization('org_new'),
    );

    const [args] = vi.mocked(service.testPrisma.model.findMany).mock.calls[0];
    expect(args.where).toMatchObject({ organizationId: null });
    expect(() =>
      runWithTenantContext({ organizationId: 'org_creator' }, () =>
        assertTenantScopedQuery({
          args,
          isCloud: true,
          model: 'Model',
          operation: 'findMany',
          tenantModelNames: new Set(['Model']),
        }),
      ),
    ).not.toThrow();
  });

  it('creates once in cloud production with no overrides, so the whole catalog is on', async () => {
    vi.mocked(isCloudDeployment).mockReturnValue(true);
    const service = makeService('production', undefined, PLATFORM);
    const created = { id: 'set_new', organizationId: 'org_1' };
    vi.spyOn(service, 'findOne').mockResolvedValue(null);
    const create = vi
      .spyOn(service, 'create')
      .mockResolvedValue(created as never);

    const result = await service.ensureForOrganization('org_1');

    expect(create).toHaveBeenCalledOnce();
    expect(service.testPrisma.model.findMany).not.toHaveBeenCalled();
    expect(
      service.testPrisma.organizationSetting.update,
    ).not.toHaveBeenCalled();
    expect(result).toBe(created);
  });

  it('reads NODE_ENV from ConfigService instead of process.env', async () => {
    vi.mocked(isCloudDeployment).mockReturnValue(true);
    const configGet = vi.fn((key: string) =>
      key === 'NODE_ENV' ? 'production' : undefined,
    );
    const service = makeService('production', configGet);
    vi.spyOn(service, 'findOne').mockResolvedValue(null);
    vi.spyOn(service, 'create').mockResolvedValue({ id: 'set_new' } as never);

    await service.ensureForOrganization('org_1');

    expect(configGet).toHaveBeenCalledWith('NODE_ENV');
  });

  it('starts a cloud organization without Storyboard', async () => {
    vi.mocked(isCloudDeployment).mockReturnValue(true);
    const service = makeService();
    vi.spyOn(service, 'findOne').mockResolvedValue(null);
    const create = vi
      .spyOn(service, 'create')
      .mockResolvedValue({ id: 'set_new' } as never);

    await service.ensureForOrganization('org_1');

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        moduleOverrides: { storyboard: false },
      }),
    );
  });

  it('re-reads after a unique constraint race', async () => {
    const service = makeService();
    const raced = { id: 'set_raced' };
    const findOne = vi
      .spyOn(service, 'findOne')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(raced as never);
    const create = vi
      .spyOn(service, 'create')
      .mockRejectedValue(makePrismaError('P2002'));

    const result = await service.ensureForOrganization('org_1');

    expect(result).toBe(raced);
    expect(create).toHaveBeenCalledOnce();
    expect(findOne).toHaveBeenNthCalledWith(
      1,
      { organizationId: 'org_1' },
      [],
      {},
    );
    expect(findOne).toHaveBeenNthCalledWith(
      2,
      { organizationId: 'org_1' },
      [],
      {},
    );
  });

  it('rethrows non-P2002 create failures without a race re-read', async () => {
    const service = makeService();
    const failure = new Error('database unavailable');
    const findOne = vi.spyOn(service, 'findOne').mockResolvedValue(null);
    vi.spyOn(service, 'create').mockRejectedValue(failure);

    await expect(service.ensureForOrganization('org_1')).rejects.toBe(failure);

    expect(findOne).toHaveBeenCalledOnce();
  });

  it('rethrows null failures without masking the original rejection', async () => {
    const service = makeService();
    vi.spyOn(service, 'findOne').mockResolvedValue(null);
    vi.spyOn(service, 'create').mockRejectedValue(null);

    await expect(service.ensureForOrganization('org_1')).rejects.toBeNull();
  });

  it('maps a missing organization relation to the canonical 404', async () => {
    const service = makeService();
    vi.spyOn(service, 'findOne').mockResolvedValue(null);
    vi.spyOn(service, 'create').mockRejectedValue(makePrismaError('P2003'));

    const failure = await service
      .ensureForOrganization('org_missing')
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(NotFoundException);
    expect((failure as NotFoundException).getStatus()).toBe(404);
    expect(failure).toHaveProperty(
      'message',
      "Organization with identifier 'org_missing' not found",
    );
  });

  it('rethrows P2002 when the winning row is still unavailable', async () => {
    const service = makeService();
    const conflict = makePrismaError('P2002');
    const findOne = vi.spyOn(service, 'findOne').mockResolvedValue(null);
    vi.spyOn(service, 'create').mockRejectedValue(conflict);

    await expect(service.ensureForOrganization('org_1')).rejects.toBe(conflict);

    expect(findOne).toHaveBeenCalledTimes(2);
    expect(findOne).toHaveBeenNthCalledWith(
      2,
      { organizationId: 'org_1' },
      [],
      {},
    );
  });
});

describe('OrganizationSettingsService module preference validation', () => {
  it('passes valid preferences to canonical persistence without changing unrelated settings', async () => {
    const preferences = { automation: true, turbo: false };
    const patch = vi.spyOn(BaseService.prototype, 'patch').mockResolvedValue({
      id: 'settings-1',
      moduleOverrides: preferences,
    } as never);
    try {
      const saved = await makeService().patch('settings-1', {
        moduleOverrides: preferences,
        isWatermarkEnabled: true,
      });
      expect(patch).toHaveBeenCalledWith(
        'settings-1',
        { moduleOverrides: preferences, isWatermarkEnabled: true },
        [],
      );
      expect(saved.moduleOverrides).toEqual(preferences);
    } finally {
      patch.mockRestore();
    }
  });
  it.each([null, [], { unknown: true }, { automation: 'true' }])(
    'rejects malformed in-process updates before any persistence: %j',
    async (moduleOverrides) => {
      const service = makeService();
      await expect(
        service.patch('settings-1', { moduleOverrides } as never),
      ).rejects.toThrow('Invalid organization module preferences');
    },
  );
});

describe('OrganizationSettingsService.findOne paid-access hint', () => {
  function makeHintService(isGated: boolean) {
    const paidAccess = {
      isSubscriptionGatedFresh: vi.fn().mockResolvedValue(isGated),
    };
    const service = new OrganizationSettingsService(
      { model: { findMany: vi.fn().mockResolvedValue([]) } } as never,
      { warn: () => undefined } as unknown as LoggerService,
      { get: () => paidAccess } as unknown as ModuleRef,
      { get: vi.fn() } as unknown as ConfigService,
    );
    vi.spyOn(BaseService.prototype, 'findOne').mockResolvedValue({
      hasOrganizationBilling: true,
      hasPaidModuleSubscription: null,
      organizationId: 'org_1',
    } as never);
    return { paidAccess, service };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('skips the billing reads unless a caller asks for the hint', async () => {
    const { paidAccess, service } = makeHintService(false);

    const settings = await service.findOne({ organizationId: 'org_1' });

    expect(paidAccess.isSubscriptionGatedFresh).not.toHaveBeenCalled();
    expect(settings?.hasPaidModuleSubscription).toBeNull();
  });

  it('resolves the hint when includePaidHint is set', async () => {
    const { paidAccess, service } = makeHintService(false);

    const settings = await service.findOne({ organizationId: 'org_1' }, [], {
      includePaidHint: true,
    });

    expect(paidAccess.isSubscriptionGatedFresh).toHaveBeenCalledWith('org_1');
    expect(settings?.hasPaidModuleSubscription).toBe(true);
  });
});
