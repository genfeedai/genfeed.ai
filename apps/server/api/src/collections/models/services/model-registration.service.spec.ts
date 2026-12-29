import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import { findUnpriceableModelIds } from '@api/collections/models/utils/model-pricing-attention.util';
import type { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ModelLifecycle } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { assertTenantScopedQuery } from '@libs/prisma/tenant-guard';
import { ForbiddenException } from '@nestjs/common';

vi.mock('@api/collections/models/utils/model-pricing-attention.util', () => ({
  findUnpriceableModelIds: vi.fn(),
  unpriceableModelsScope: vi.fn(() => ({ isDeleted: false })),
}));

const organizationId = testId('org');
const modelId = testId('model');
const modelKey = 'black-forest-labs/flux-1.1-pro';

function makeModel(overrides: Record<string, unknown> = {}) {
  return {
    id: modelId,
    isActive: true,
    isDeleted: false,
    key: modelKey,
    lifecycle: ModelLifecycle.AVAILABLE,
    organizationId: null,
    ...overrides,
  };
}

function makeService() {
  const modelsService = {
    findOne: vi.fn(),
  };
  const orgSettingsService = {
    resolveEnabledModelIds: vi.fn(),
  };
  const service = new ModelRegistrationService(
    {} as PrismaService,
    orgSettingsService as unknown as OrganizationSettingsService,
    createMockLogger(),
    modelsService as unknown as ModelsService,
  );

  return { modelsService, orgSettingsService, service };
}

describe('ModelRegistrationService.validateModelForOrg', () => {
  it.each([
    'openai/gpt-image-1.5',
    'google/veo-2',
    'imagen-4',
    'openai/gpt-image-2:older',
    'fal/openai/gpt-image-2/edit',
    'fal-ai/nano-banana/edit',
    'google/nano-banana',
  ])(
    'stops the saved key %s even without a current provider row',
    async (key) => {
      const { service } = makeService();
      await expect(
        service.validateModelForOrg(key, organizationId),
      ).rejects.toThrow('was retired. Pick a new model');
      await expect(
        service.assertNotRetired(key, organizationId),
      ).rejects.toThrow('was retired. Pick a new model');
    },
  );
  it('does not let a workspace enablement override a retired image alias', async () => {
    const { service, modelsService, orgSettingsService } = makeService();
    const key = 'google/gemini-2.5-flash-image';
    modelsService.findOne.mockResolvedValue(makeModel({ key }));
    orgSettingsService.resolveEnabledModelIds.mockResolvedValue([modelId]);
    await expect(
      service.validateModelForOrg(key, organizationId),
    ).rejects.toThrow('was retired. Pick a new model');
  });
  it('refuses an older extension reply request without choosing a paid replacement', async () => {
    const { service } = makeService();
    await expect(
      service.validateModelForOrg('gpt-image-1', organizationId),
    ).rejects.toThrow('Unknown model: gpt-image-1');
  });
  it('allows a model in the organization enabled set', async () => {
    const { modelsService, orgSettingsService, service } = makeService();
    const model = makeModel();
    modelsService.findOne.mockResolvedValue(model);
    orgSettingsService.resolveEnabledModelIds.mockResolvedValue([
      modelId,
      testId('model', 2),
    ]);

    await expect(
      service.validateModelForOrg(modelKey, organizationId),
    ).resolves.toEqual(model);
    expect(orgSettingsService.resolveEnabledModelIds).toHaveBeenCalledWith(
      organizationId,
    );
  });

  it('403s when the organization has no model enabled', async () => {
    const { modelsService, orgSettingsService, service } = makeService();
    modelsService.findOne.mockResolvedValue(makeModel());
    orgSettingsService.resolveEnabledModelIds.mockResolvedValue([]);

    await expect(
      service.validateModelForOrg(modelKey, organizationId),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.validateModelForOrg(modelKey, organizationId),
    ).rejects.toThrow('No models enabled for this workspace');
  });

  it('403s a model the organization turned off', async () => {
    const { modelsService, orgSettingsService, service } = makeService();
    modelsService.findOne.mockResolvedValue(makeModel());
    orgSettingsService.resolveEnabledModelIds.mockResolvedValue([
      testId('model', 9),
    ]);

    await expect(
      service.validateModelForOrg(modelKey, organizationId),
    ).rejects.toThrow('Model not enabled for this organization');
  });

  it('reports an inactive model as switched off before reading the enabled set', async () => {
    const { modelsService, orgSettingsService, service } = makeService();
    modelsService.findOne.mockResolvedValue(makeModel({ isActive: false }));

    await expect(
      service.validateModelForOrg(modelKey, organizationId),
    ).rejects.toThrow('Model is not available for execution');
    expect(orgSettingsService.resolveEnabledModelIds).not.toHaveBeenCalled();
  });

  it('stops with a clear error when the model is Retired, never resolving another model', async () => {
    const { modelsService, orgSettingsService, service } = makeService();
    const retired = makeModel({
      isActive: false,
      label: 'Old Flux',
      lifecycle: ModelLifecycle.RETIRED,
    });
    modelsService.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(retired);
    orgSettingsService.resolveEnabledModelIds.mockResolvedValue([modelId]);

    await expect(
      service.validateModelForOrg(modelKey, organizationId),
    ).rejects.toThrow(
      'The model Old Flux was retired. Pick a new model, then run it again.',
    );
    expect(modelsService.findOne).toHaveBeenCalledTimes(2);
  });

  describe('when the platform chose the model and the allowlist is skipped', () => {
    it('allows a model that is not on the organization list, without reading it', async () => {
      const { modelsService, orgSettingsService, service } = makeService();
      const model = makeModel();
      modelsService.findOne.mockResolvedValue(model);

      await expect(
        service.validateModelForOrg(modelKey, organizationId, {
          isAllowlistSkipped: true,
        }),
      ).resolves.toEqual(model);
      expect(orgSettingsService.resolveEnabledModelIds).not.toHaveBeenCalled();
    });

    it.each([
      [
        'a retired model',
        { lifecycle: ModelLifecycle.RETIRED, label: 'Old Flux' },
        'The model Old Flux was retired. Pick a new model, then run it again.',
      ],
      [
        'an inactive model',
        { isActive: false },
        'Model is not available for execution',
      ],
      [
        "another organization's private model",
        { organizationId: testId('organization', 99) },
        'Model not available for this organization',
      ],
    ])('still refuses %s', async (_name, overrides, message) => {
      const { modelsService, service } = makeService();
      modelsService.findOne.mockResolvedValue(makeModel(overrides));

      await expect(
        service.validateModelForOrg(modelKey, organizationId, {
          isAllowlistSkipped: true,
        }),
      ).rejects.toThrow(message);
    });
  });
});

describe('ModelRegistrationService.assertNotRetired', () => {
  it('stops a catalog model that is Retired', async () => {
    const { modelsService, service } = makeService();
    modelsService.findOne.mockResolvedValueOnce(
      makeModel({ label: 'Old Flux', lifecycle: ModelLifecycle.RETIRED }),
    );

    await expect(
      service.assertNotRetired(modelKey, organizationId),
    ).rejects.toThrow(
      'The model Old Flux was retired. Pick a new model, then run it again.',
    );
  });

  it.each([
    ['a model that is not Retired', makeModel()],
    ['a key the catalog does not carry', null],
  ])('lets %s through', async (_name, row) => {
    const { modelsService, service } = makeService();
    modelsService.findOne.mockResolvedValue(row);

    await expect(
      service.assertNotRetired(modelKey, organizationId),
    ).resolves.toBeUndefined();
  });
});

describe('ModelRegistrationService.listPublicModelSamples', () => {
  function makeSampleService(findIngredients: () => Promise<unknown[]>) {
    const findFirst = vi.fn().mockResolvedValue({
      category: 'video',
      key: 'fal/kling/v4.5',
      providerOffers: [
        { executionModel: { endpoint: 'kwaivgi/kling', key: 'kwaivgi/kling' } },
      ],
    });
    const findMany = vi.fn(findIngredients);
    const service = new ModelRegistrationService(
      asPrismaService({ ingredient: { findMany }, model: { findFirst } }),
      {} as OrganizationSettingsService,
      createMockLogger(),
      {} as ModelsService,
    );
    return { findFirst, findMany, service };
  }
  const row = {
    category: 'VIDEO',
    cdnUrl: 'https://cdn.genfeed.test/a.mp4',
    createdAt: new Date(),
    id: 'a',
    thumbnailUrl: 'https://cdn.genfeed.test/a.webp',
  };

  it('returns playable public outputs, including those of its providers', async () => {
    const { findFirst, findMany, service } = makeSampleService(async () => [
      row,
      { ...row, cdnUrl: null, id: 'b' },
    ]);
    await expect(
      service.listPublicModelSamples('fal/kling/v4.5'),
    ).resolves.toEqual([
      {
        id: 'a',
        kind: 'video',
        thumbnailUrl: 'https://cdn.genfeed.test/a.webp',
        url: 'https://cdn.genfeed.test/a.mp4',
      },
    ]);
    expect(findFirst.mock.calls[0][0].where).toMatchObject({
      isPublic: true,
      organizationId: null,
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([
            { modelUsed: { in: ['fal/kling/v4.5', 'kwaivgi/kling'] } },
          ]),
          scope: 'PUBLIC',
        }),
      }),
    );
  });

  it('returns them inside a workspace request, where the tenant guard is on', async () => {
    const { findFirst, findMany, service } = makeSampleService(async () => [
      row,
    ]);

    const samples = await runWithTenantContext({ organizationId }, () =>
      service.listPublicModelSamples('fal/kling/v4.5'),
    );

    expect(samples.map(({ id }) => id)).toEqual(['a']);
    const reads = [
      { args: findFirst.mock.calls[0][0], model: 'Model' },
      { args: (findMany.mock.calls as unknown[][])[0][0], model: 'Ingredient' },
    ];
    for (const { args, model } of reads) {
      expect(() =>
        runWithTenantContext({ organizationId }, () =>
          assertTenantScopedQuery({
            args,
            isCloud: true,
            model,
            operation: 'findMany',
            tenantModelNames: new Set(['Ingredient', 'Model']),
          }),
        ),
      ).not.toThrow();
    }
    // Naming the workspace must not open its private rows or its own models.
    expect(reads[0].args.where).toMatchObject({
      isPublic: true,
      organizationId: null,
    });
    expect(reads[1].args).toMatchObject({ where: { scope: 'PUBLIC' } });
  });

  it('gives none instead of failing the options when the read fails', async () => {
    const { service } = makeSampleService(async () => {
      throw new Error('database down');
    });
    await expect(
      service.listPublicModelSamples('fal/kling/v4.5'),
    ).resolves.toEqual([]);
  });
});

describe('ModelRegistrationService.listCallableGenerationModels', () => {
  const schnellKey = 'black-forest-labs/flux-schnell';

  function makeListService() {
    const findMany = vi.fn();
    const orgSettingsService = {
      resolveEnabledModelIds: vi.fn(),
    };
    const service = new ModelRegistrationService(
      asPrismaService({ model: { findMany } }),
      orgSettingsService as unknown as OrganizationSettingsService,
      createMockLogger(),
      { findOne: vi.fn() } as unknown as ModelsService,
    );
    return { findMany, orgSettingsService, service };
  }

  it('returns no keys and does not query when the allowlist is empty', async () => {
    const { findMany, orgSettingsService, service } = makeListService();
    vi.mocked(findUnpriceableModelIds).mockClear();
    orgSettingsService.resolveEnabledModelIds.mockResolvedValue([]);

    await expect(
      service.listCallableGenerationModels(organizationId),
    ).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
    expect(findUnpriceableModelIds).not.toHaveBeenCalled();
  });

  it('returns enabled catalog keys and skips blank keys', async () => {
    const { findMany, orgSettingsService, service } = makeListService();
    vi.mocked(findUnpriceableModelIds).mockResolvedValue(['red-model']);
    orgSettingsService.resolveEnabledModelIds.mockResolvedValue([
      modelId,
      'blank',
      'text-model',
    ]);
    findMany.mockResolvedValue([
      {
        category: 'image',
        id: modelId,
        key: schnellKey,
        label: 'FLUX.1 Schnell',
      },
      {
        category: 'image',
        id: 'blank',
        key: '   ',
        label: 'Blank',
      },
      {
        category: 'text',
        id: 'text-model',
        key: 'openrouter/text',
        label: 'Text',
      },
    ]);

    await expect(
      service.listCallableGenerationModels(organizationId),
    ).resolves.toEqual([
      {
        key: schnellKey,
        label: 'FLUX.1 Schnell',
        type: 'image',
      },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          category: {
            in: ['image', 'image-edit', 'video', 'voice', 'music'],
          },
          AND: [
            { id: { in: [modelId, 'blank', 'text-model'] } },
            { id: { notIn: ['red-model'] } },
          ],
          isActive: true,
          isDeleted: false,
          lifecycle: { not: ModelLifecycle.RETIRED },
        }),
      }),
    );
  });

  it('says which video models cannot be muted (#14408)', async () => {
    const { findMany, orgSettingsService, service } = makeListService();
    vi.mocked(findUnpriceableModelIds).mockResolvedValue([]);
    orgSettingsService.resolveEnabledModelIds.mockResolvedValue(['a', 'b']);
    const row = (id: string, key: string) => ({
      category: 'video',
      id,
      key,
      label: key,
    });
    findMany.mockResolvedValue([
      row('a', 'fal/kling/v4.5-preview/text-to-video'),
      row('b', 'kwaivgi/kling-v4'),
    ]);

    const [preview, other] = await service.listCallableGenerationModels(
      organizationId,
      'video',
    );

    expect(preview?.note).toMatch(/always returns a video with sound/i);
    expect(preview?.note).toMatch(/output size follows that image/i);
    expect(other).not.toHaveProperty('note');
  });

  it('limits the catalog to the requested generation type', async () => {
    const { findMany, orgSettingsService, service } = makeListService();
    vi.mocked(findUnpriceableModelIds).mockResolvedValue([]);
    orgSettingsService.resolveEnabledModelIds.mockResolvedValue([
      'video-model',
    ]);
    findMany.mockResolvedValue([
      {
        category: 'video',
        id: 'video-model',
        key: 'kwaivgi/kling-v3-video',
        label: ' Kling ',
      },
    ]);

    await expect(
      service.listCallableGenerationModels(organizationId, 'video'),
    ).resolves.toEqual([
      {
        key: 'kwaivgi/kling-v3-video',
        label: 'Kling',
        type: 'video',
      },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          category: { in: ['video'] },
        }),
      }),
    );
  });
  it('lists only enabled, priceable text models and never offers them as media generation types', async () => {
    const { findMany, orgSettingsService, service } = makeListService();
    vi.mocked(findUnpriceableModelIds).mockResolvedValue(['red-model']);
    orgSettingsService.resolveEnabledModelIds.mockResolvedValue([
      'text-model',
      'blank',
    ]);
    findMany.mockResolvedValue([
      {
        category: 'text',
        id: 'text-model',
        key: ' openrouter/text ',
        label: ' Text ',
      },
      { category: 'text', id: 'blank', key: '   ', label: 'Blank' },
    ]);

    await expect(
      service.listCallableTextModels(organizationId),
    ).resolves.toEqual([{ key: 'openrouter/text', label: 'Text' }]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: [
            { id: { in: ['text-model', 'blank'] } },
            { id: { notIn: ['red-model'] } },
          ],
          category: { in: ['text'] },
          isActive: true,
          isDeleted: false,
          lifecycle: { not: ModelLifecycle.RETIRED },
        }),
      }),
    );
    await expect(
      service.listCallableGenerationModels(
        organizationId,
        'text' as unknown as 'image',
      ),
    ).resolves.toEqual([]);
  });

  it('never lists an image-reading model as a text model', async () => {
    const { findMany, orgSettingsService, service } = makeListService();
    vi.mocked(findUnpriceableModelIds).mockResolvedValue([]);
    orgSettingsService.resolveEnabledModelIds.mockResolvedValue([
      'writer',
      'reader',
    ]);
    findMany.mockResolvedValue([
      {
        capabilities: [],
        category: 'text',
        id: 'writer',
        key: 'openrouter/text',
        label: 'Text',
      },
      {
        capabilities: ['brand-ocr'],
        category: 'text',
        id: 'reader',
        key: 'fal-ai/florence-2-large',
        label: 'Florence-2 Large (Brand OCR)',
      },
    ]);

    await expect(
      service.listCallableTextModels(organizationId),
    ).resolves.toEqual([{ key: 'openrouter/text', label: 'Text' }]);
  });

  it('returns no text keys and does not query when the allowlist is empty', async () => {
    const { findMany, orgSettingsService, service } = makeListService();
    orgSettingsService.resolveEnabledModelIds.mockResolvedValue([]);

    await expect(
      service.listCallableTextModels(organizationId),
    ).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});

it('keeps saved Kling Replicate selections callable only through their enabled logical model', async () => {
  const { modelsService, orgSettingsService, service } = makeService();
  const key = 'kwaivgi/kling-v4.5-preview';
  const variant = makeModel({
    key,
    isProviderVariant: true,
    provider: 'replicate',
  });
  const logical = makeModel({
    key: 'fal/kling/v4.5-preview/text-to-video',
    id: 'logical',
  });
  modelsService.findOne.mockImplementation(async ({ key: requested }) =>
    requested === key ? variant : requested === logical.key ? logical : null,
  );
  orgSettingsService.resolveEnabledModelIds.mockResolvedValue(['logical']);
  await expect(
    service.validateModelForOrg(key, organizationId),
  ).resolves.toEqual(variant);
  orgSettingsService.resolveEnabledModelIds.mockResolvedValue(['unrelated']);
  await expect(
    service.validateModelForOrg(key, organizationId),
  ).rejects.toThrow(ForbiddenException);
});
