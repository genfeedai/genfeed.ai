import { PRICING_ATTENTION_SELECT } from '@api/collections/models/services/public-model-catalog.types';
import { buildCrunContract } from '@api/services/integrations/crun/contracts/crun-contract-import.service';
import {
  CRUN_IMAGE_MANIFEST,
  CRUN_PRICING_SNAPSHOT,
  CRUN_VIDEO_MANIFEST,
  getCrunPricingSnapshot,
} from '@api/services/integrations/crun/contracts/crun-manifest';
import inputSchema from '@api/services/prompt-builder/builders/replicate/fixtures/kling-v4.5-preview.input.json';

vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import { ModelsService } from '@api/collections/models/services/models.service';
import {
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
  PricingType,
} from '@genfeedai/contracts';
import {
  DEFAULT_GENERATION_MARGIN_MULTIPLIER,
  mapReplicateBillingTiers,
  quoteReviewedProviderPricing,
  TRAINED_MODEL_IMAGE_RATE,
} from '@genfeedai/pricing';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const TRAINED_VERSION = `genfeedai/portrait-lora-v2:${'0f'.repeat(32)}`;

type MockModelDelegate = {
  count: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  findFirst: ReturnType<typeof vi.fn>;
  findMany: ReturnType<typeof vi.fn>;
  findUnique: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  updateMany: ReturnType<typeof vi.fn>;
};

type MockProviderContractDelegate = {
  findMany: ReturnType<typeof vi.fn>;
  findUnique: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
};

function makeModel(overrides: Record<string, unknown> = {}) {
  return {
    category: ModelCategory.IMAGE,
    config: { owner: 'google' },
    cost: 5,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    id: 'model-1',
    isActive: true,
    isDefault: false,
    isDeleted: false,
    isDiscovered: false,
    lifecycle: ModelLifecycle.AVAILABLE,
    endpoint: 'google/imagen-4',
    key: 'google/imagen-4',
    label: 'Imagen 4',
    organizationId: null,
    provider: ModelProvider.REPLICATE,
    supportsFeatures: [],
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('ModelsService', () => {
  let service: ModelsService;
  let modelDelegate: MockModelDelegate;
  let providerContractDelegate: MockProviderContractDelegate;

  beforeEach(() => {
    modelDelegate = {
      count: vi.fn(),
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    };
    providerContractDelegate = {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn(),
      update: vi.fn(),
    };

    const transaction = {
      model: modelDelegate,
      modelProviderContract: providerContractDelegate,
    };

    service = new ModelsService(
      asPrismaService({
        $transaction: vi.fn(
          (callback: (client: typeof transaction) => unknown) =>
            callback(transaction),
        ),
        model: modelDelegate,
        modelProviderContract: providerContractDelegate,
        providerRoutingSetting: { findMany: vi.fn().mockResolvedValue([]) },
        organization: {
          findUnique: vi.fn().mockResolvedValue({
            label: 'Acme Corp',
            slug: 'acme-corp',
          }),
        },
      }),
      createMockLogger(),
    );
  });

  it('reads an exact raw billable profile with tenant visibility and no display-price projection', async () => {
    modelDelegate.findFirst.mockResolvedValue(
      makeModel({
        key: 'google/imagen-4:version',
        cost: 7,
        providerCostUsd: 0.15,
        costPerUnit: null,
        minCost: null,
        isFree: false,
        hasResolutionOptions: false,
        hasAudioToggle: false,
        providerInputSchema: null,
        reviewedProviderContractVersion: null,
        pendingProviderContractVersion: null,
        providerContracts: [],
      }),
    );
    const profile = await service.findBillablePricingProfile(
      'google/imagen-4:version',
      'org-1',
    );
    expect(profile?.cost).toBe(7);
    expect(profile?.providerCostUsd).toBe(0.15);
    expect(modelDelegate.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          key: 'google/imagen-4:version',
          isDeleted: false,
          OR: [{ organizationId: 'org-1' }, { organizationId: null }],
        }),
        select: expect.objectContaining({ providerCostUsd: true }),
      }),
    );
    // Contract history is loaded separately, never joined onto the model.
    expect(modelDelegate.findFirst.mock.calls[0][0].select).not.toHaveProperty(
      'providerContracts',
    );
  });

  it('stores canonical model fields in columns and provider metadata in config', async () => {
    modelDelegate.create.mockResolvedValue(makeModel());

    const result = await service.create({
      category: ModelCategory.IMAGE,
      cost: 5,
      isDefault: true,
      isDiscovered: true,
      key: 'google/imagen-4',
      label: 'Imagen 4',
      margin: 0.2,
      provider: ModelProvider.REPLICATE,
      providerConfig: { owner: 'google' },
    });

    expect(modelDelegate.create).toHaveBeenCalledWith({
      data: {
        category: ModelCategory.IMAGE,
        config: { owner: 'google' },
        cost: 5,
        isActive: true,
        isDefault: false,
        isDiscovered: true,
        isLegacy: false,
        lifecycle: ModelLifecycle.AVAILABLE,
        endpoint: 'google/imagen-4',
        key: 'google/imagen-4',
        label: 'Imagen 4',
        margin: 0.2,
        provider: ModelProvider.REPLICATE,
      },
    });
    expect(result.providerConfig).toEqual({ owner: 'google' });
  });

  it('creates a Legacy row with no successor', async () => {
    modelDelegate.create.mockResolvedValue(
      makeModel({ isLegacy: true, lifecycle: ModelLifecycle.LEGACY }),
    );

    await service.create({
      category: ModelCategory.IMAGE,
      cost: 5,
      key: 'google/imagen-4',
      label: 'Imagen 4',
      lifecycle: ModelLifecycle.LEGACY,
      provider: ModelProvider.REPLICATE,
    });

    expect(modelDelegate.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        isActive: true,
        isDefault: false,
        isLegacy: true,
        lifecycle: ModelLifecycle.LEGACY,
      }),
    });
  });

  it('queries canonical fields directly', async () => {
    modelDelegate.findFirst.mockResolvedValue(makeModel());

    await service.findOne({ key: 'google/imagen-4' });

    expect(modelDelegate.findFirst).toHaveBeenCalledWith({
      include: {
        providerContracts: PRICING_ATTENTION_SELECT.providerContracts,
        providerOffers: {
          select: { executionModel: { select: { key: true } } },
        },
      },
      where: { isDeleted: false, key: 'google/imagen-4' },
    });
  });

  it('keeps Legacy callable and synchronizes compatibility fields', async () => {
    const current = makeModel();
    modelDelegate.findFirst.mockResolvedValueOnce(current);
    modelDelegate.findUnique.mockResolvedValue(current);
    modelDelegate.update.mockResolvedValue(
      makeModel({ isLegacy: true, lifecycle: ModelLifecycle.LEGACY }),
    );

    await service.transitionLifecycle('model-1', ModelLifecycle.LEGACY);

    expect(modelDelegate.update).toHaveBeenCalledWith({
      data: expect.objectContaining({
        isActive: true,
        isDefault: false,
        isLegacy: true,
        lifecycle: ModelLifecycle.LEGACY,
      }),
      where: { id: 'model-1' },
    });
  });

  it('retires a model without naming a successor and deactivates it', async () => {
    const current = makeModel();
    modelDelegate.findFirst.mockResolvedValueOnce(current);
    modelDelegate.findUnique.mockResolvedValue(current);
    modelDelegate.update.mockResolvedValue(
      makeModel({ isActive: false, lifecycle: ModelLifecycle.RETIRED }),
    );

    await service.transitionLifecycle('model-1', ModelLifecycle.RETIRED);

    expect(modelDelegate.update).toHaveBeenCalledWith({
      data: expect.objectContaining({
        isActive: false,
        isDefault: false,
        isLegacy: false,
        lifecycle: ModelLifecycle.RETIRED,
      }),
      where: { id: 'model-1' },
    });
  });

  it('touches discovered rows by provider endpoint without crossing providers', async () => {
    const lastSyncedAt = new Date('2026-08-20T12:00:00.000Z');

    await service.touchDiscoveredModels(
      ModelProvider.FAL,
      ['google/nano-banana-2-lite'],
      lastSyncedAt,
    );

    expect(modelDelegate.updateMany).toHaveBeenCalledWith({
      data: { lastSyncedAt },
      where: {
        endpoint: { in: ['google/nano-banana-2-lite'] },
        isDeleted: false,
        isDiscovered: true,
        organizationId: null,
        provider: ModelProvider.FAL,
      },
    });
  });

  it('returns only safe reviewed and pending provider contract details', async () => {
    modelDelegate.findFirst.mockResolvedValue(
      makeModel({
        pendingProviderContractVersion: 'sha256:pending',
        reviewedProviderContractVersion: 'sha256:reviewed',
      }),
    );
    providerContractDelegate.findMany.mockResolvedValue([
      {
        billingUnit: 'seconds',
        conditionalDimensions: { resolution: '768P' },
        currency: 'USD',
        discoveredAt: new Date('2026-09-01T08:00:00.000Z'),
        inputSchema: { properties: { prompt: { type: 'string' } } },
        lastSeenAt: new Date('2026-09-01T09:00:00.000Z'),
        mappingStatus: 'supported',
        openapi: { commerciallySensitive: true },
        outputSchema: { properties: { video: { type: 'object' } } },
        pricing: { accountSpecificRawPayload: true },
        pricingType: 'per-second',
        reviewStatus: 'approved',
        schemaFamily: 'video-text-v1',
        unitPrice: '0.08',
        unsupportedReason: null,
        version: 'sha256:reviewed',
      },
      {
        billingUnit: 'seconds',
        conditionalDimensions: {},
        currency: 'USD',
        discoveredAt: new Date('2026-09-01T10:00:00.000Z'),
        inputSchema: { properties: { duration: { maximum: 15 } } },
        lastSeenAt: new Date('2026-09-01T10:00:00.000Z'),
        mappingStatus: 'supported',
        outputSchema: { type: 'object' },
        pricingType: 'per-second',
        reviewStatus: 'pending',
        schemaFamily: 'video-text-v1',
        unitPrice: '0.08',
        unsupportedReason: null,
        version: 'sha256:pending',
      },
    ]);

    const result = await service.getProviderContracts('model-1');

    expect(providerContractDelegate.findMany).toHaveBeenCalledWith({
      where: {
        modelId: 'model-1',
        version: { in: ['sha256:reviewed', 'sha256:pending'] },
      },
    });
    expect(result).toMatchObject({
      endpoint: 'google/imagen-4',
      pending: { version: 'sha256:pending' },
      provider: ModelProvider.REPLICATE,
      reviewed: {
        inputSchema: { properties: { prompt: { type: 'string' } } },
        unitPrice: '0.08',
        version: 'sha256:reviewed',
      },
    });
    expect(result?.reviewed).not.toHaveProperty('openapi');
    expect(result?.reviewed).not.toHaveProperty('pricing');
  });

  it('filters, sorts, and paginates in Prisma', async () => {
    modelDelegate.findMany.mockResolvedValue([makeModel()]);
    modelDelegate.count.mockResolvedValue(1);

    const result = await service.findAll(
      { where: { category: ModelCategory.IMAGE } },
      { limit: 10, page: 1, pagination: true },
    );

    expect(modelDelegate.findMany).toHaveBeenCalledWith({
      include: {
        providerContracts: PRICING_ATTENTION_SELECT.providerContracts,
        providerOffers: {
          select: { executionModel: { select: { key: true } } },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
      skip: 0,
      take: 10,
      where: { category: ModelCategory.IMAGE, isDeleted: false },
    });
    expect(modelDelegate.count).toHaveBeenCalledWith({
      where: { category: ModelCategory.IMAGE, isDeleted: false },
    });
    expect(result.totalDocs).toBe(1);
  });

  it('builds orderBy as an array of single-key objects from input.orderBy', async () => {
    modelDelegate.findMany.mockResolvedValue([makeModel()]);
    modelDelegate.count.mockResolvedValue(1);

    await service.findAll(
      {
        orderBy: { isHighlighted: -1, label: 1 },
        where: { category: ModelCategory.IMAGE },
      },
      { limit: 10, page: 1, pagination: true },
    );

    expect(modelDelegate.findMany).toHaveBeenCalledWith({
      include: {
        providerContracts: PRICING_ATTENTION_SELECT.providerContracts,
        providerOffers: {
          select: { executionModel: { select: { key: true } } },
        },
      },
      orderBy: [{ isHighlighted: 'desc' }, { label: 'asc' }],
      skip: 0,
      take: 10,
      where: { category: ModelCategory.IMAGE, isDeleted: false },
    });
  });

  it('builds orderBy as an array of single-key objects from options.sort', async () => {
    modelDelegate.findMany.mockResolvedValue([makeModel()]);
    modelDelegate.count.mockResolvedValue(1);

    await service.findAll(
      { where: { category: ModelCategory.IMAGE } },
      {
        limit: 10,
        page: 1,
        pagination: true,
        sort: { isDefault: -1, label: 1 },
      },
    );

    expect(modelDelegate.findMany).toHaveBeenCalledWith({
      include: {
        providerContracts: PRICING_ATTENTION_SELECT.providerContracts,
        providerOffers: {
          select: { executionModel: { select: { key: true } } },
        },
      },
      orderBy: [{ isDefault: 'desc' }, { label: 'asc' }],
      skip: 0,
      take: 10,
      where: { category: ModelCategory.IMAGE, isDeleted: false },
    });
  });

  it('restricts findAll to org-owned or global rows when an organizationId is supplied', async () => {
    modelDelegate.findMany.mockResolvedValue([]);
    modelDelegate.count.mockResolvedValue(0);

    await service.findAll(
      {
        where: {
          OR: [{ key: 'a' }, { key: 'b' }],
          organizationId: 'org-1',
        },
      },
      { limit: 10, page: 1, pagination: true },
    );

    const expectedWhere = {
      AND: [
        { OR: [{ key: 'a' }, { key: 'b' }] },
        { OR: [{ organizationId: 'org-1' }, { organizationId: null }] },
      ],
      isDeleted: false,
    };
    expect(modelDelegate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expectedWhere }),
    );
    expect(modelDelegate.count).toHaveBeenCalledWith({ where: expectedWhere });
  });

  it('reads the public catalog through a narrow, platform-only projection', async () => {
    // First read: the private pricing classification (nothing unpriceable).
    modelDelegate.findMany.mockResolvedValueOnce([]);
    modelDelegate.findMany.mockResolvedValue([
      makeModel({
        capabilities: ['text-to-image'],
        isHighlighted: true,
        providerCostUsd: 0.01,
        providerOffers: [],
      }),
    ]);
    modelDelegate.count.mockResolvedValue(1);

    const result = await service.findPublicCatalog(
      { category: ModelCategory.IMAGE },
      { limit: 100, page: 1, pagination: true },
    );

    expect(modelDelegate.findMany).toHaveBeenCalledWith({
      orderBy: [
        { isHighlighted: 'desc' },
        { isDefault: 'desc' },
        { label: 'asc' },
      ],
      select: expect.objectContaining({
        capabilities: true,
        category: true,
        id: true,
        isHighlighted: true,
        key: true,
        label: true,
        providerCostUsd: true,
      }),
      skip: 0,
      take: 100,
      where: {
        category: ModelCategory.IMAGE,
        isActive: true,
        isDeleted: false,
        isLegacy: false,
        isProviderVariant: false,
        isPublic: true,
        organizationId: null,
      },
    });
    const findManyArgs = modelDelegate.findMany.mock.calls[1]?.[0];
    if (!findManyArgs) {
      throw new Error('Expected public catalog query');
    }
    expect(findManyArgs.select).not.toHaveProperty('endpoint');
    expect(findManyArgs.select).not.toHaveProperty('providerConfig');
    expect(findManyArgs.select).not.toHaveProperty('providerSyncStatus');
    expect(result.docs[0]).not.toHaveProperty('providerCostUsd');
    expect(result.totalDocs).toBe(1);
  });

  it('leaves unpriceable (red) models out of the public catalog, server-side', async () => {
    const priced = makeModel({
      cost: 5,
      id: 'priced',
      isFree: false,
      providerContracts: [],
      providerCostUsd: 0.04,
      providerOffers: [],
      pricingType: 'flat',
    });
    const unpriceable = makeModel({
      cost: 0,
      id: 'unpriceable',
      isFree: false,
      key: 'minimax/hailuo-2.3-fast',
      providerContracts: [],
      providerCostUsd: null,
      pricingType: 'flat',
    });
    modelDelegate.findMany.mockResolvedValueOnce([priced, unpriceable]);
    modelDelegate.findMany.mockResolvedValue([priced]);
    modelDelegate.count.mockResolvedValue(1);

    const result = await service.findPublicCatalog(
      { category: ModelCategory.IMAGE },
      { limit: 100, page: 1, pagination: true },
    );

    const catalogWhere = modelDelegate.findMany.mock.calls[1]?.[0]?.where;
    expect(catalogWhere).toMatchObject({
      id: { notIn: ['unpriceable'] },
      isActive: true,
      isPublic: true,
      organizationId: null,
    });
    expect(modelDelegate.count).toHaveBeenCalledWith({ where: catalogWhere });
    expect(result.docs.map((doc) => doc.id)).toEqual(['priced']);
  });

  it('clears only competing defaults in the same registry scope', async () => {
    modelDelegate.updateMany.mockResolvedValue({ count: 1 });

    await service.clearOtherDefaults(
      ModelCategory.IMAGE,
      'org-1',
      'selected-model',
    );

    expect(modelDelegate.updateMany).toHaveBeenCalledWith({
      data: { isDefault: false },
      where: {
        category: ModelCategory.IMAGE,
        id: { not: 'selected-model' },
        isDefault: true,
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
  });

  it('rejects bulk updates without an explicit organization scope', async () => {
    await expect(
      service.patchAll({ category: ModelCategory.IMAGE }, { isDefault: false }),
    ).rejects.toMatchObject({
      response: {
        detail: 'organizationId is required for bulk model updates',
        title: 'Validation Error',
      },
    });

    expect(modelDelegate.updateMany).not.toHaveBeenCalled();
  });

  // `normalizeWhere` drops `undefined`, so a present-but-undefined scope widens
  // the write exactly like an omitted key and must be rejected the same way.
  it('rejects bulk updates with an undefined organization scope', async () => {
    await expect(
      service.patchAll({ organizationId: undefined }, { isDefault: false }),
    ).rejects.toMatchObject({
      response: {
        detail: 'organizationId is required for bulk model updates',
        title: 'Validation Error',
      },
    });

    expect(modelDelegate.updateMany).not.toHaveBeenCalled();
  });

  it('rejects non-record bulk update filters', async () => {
    await expect(
      service.patchAll([] as never, { isDefault: false }),
    ).rejects.toMatchObject({
      response: {
        detail: 'Filter criteria are required',
        title: 'Validation Error',
      },
    });

    expect(modelDelegate.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a bulk patch that omits the organization scope', async () => {
    await expect(
      service.patchAll({ key: 'google/imagen-4' }, { isDefault: false }),
    ).rejects.toMatchObject({
      response: {
        detail: 'organizationId is required for bulk model updates',
        title: 'Validation Error',
      },
    });

    expect(modelDelegate.updateMany).not.toHaveBeenCalled();
  });

  it('permits a bulk patch scoped to the global registry', async () => {
    modelDelegate.updateMany.mockResolvedValue({ count: 2 });

    const result = await service.patchAll(
      { key: 'google/imagen-4', organizationId: null },
      { isDefault: false },
    );

    expect(modelDelegate.updateMany).toHaveBeenCalledWith({
      data: { isDefault: false },
      where: {
        isDeleted: false,
        key: 'google/imagen-4',
        organizationId: null,
      },
    });
    expect(result).toEqual({ modifiedCount: 2 });
  });

  it('creates a private model from a completed training', async () => {
    modelDelegate.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(
      makeModel({
        id: 'base-model',
        key: 'black-forest-labs/flux-kontext-pro',
        supportsFeatures: ['reference-image'],
      }),
    );
    modelDelegate.create.mockResolvedValue(
      makeModel({
        id: 'trained-model',
        key: 'genfeedai/acme-corp/portrait-lora-v2',
        organizationId: 'org-1',
        parentModelId: 'base-model',
        trainingId: 'training-1',
      }),
    );

    await service.createFromTraining({
      config: {
        baseModel: 'black-forest-labs/flux-kontext-pro',
        model: TRAINED_VERSION,
        trigger: 'TOK',
      },
      id: 'training-1',
      label: 'Portrait LoRA V2',
      organizationId: 'org-1',
    } as never);

    expect(modelDelegate.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        category: ModelCategory.IMAGE,
        cost: 0,
        endpoint: TRAINED_VERSION,
        externalId: TRAINED_VERSION,
        isPublic: false,
        key: 'genfeedai/acme-corp/portrait-lora-v2',
        organizationId: 'org-1',
        parentModelId: 'base-model',
        pricingType: PricingType.FLAT,
        provider: ModelProvider.REPLICATE,
        providerCostUsd: TRAINED_MODEL_IMAGE_RATE.unitPriceUsd,
        supportsFeatures: ['reference-image', 'lora-weights', 'trigger-word'],
        trainingId: 'training-1',
        triggerWord: 'TOK',
      }),
    });
  });

  it.each([
    ['no version', {}],
    [
      'the trainer key',
      { model: `replicate/fast-flux-trainer:${'a'.repeat(64)}` },
    ],
    ['a training id', { model: 'r8qv3kq1xnrm80cmz0abcdefgh' }],
  ])('refuses a training whose output is %s', async (_label, config) => {
    modelDelegate.findFirst.mockResolvedValue(null);

    await expect(
      service.createFromTraining({
        config,
        id: 'training-1',
        label: 'Portrait LoRA V2',
        organizationId: 'org-1',
      } as never),
    ).rejects.toThrow('Training training-1 has no runnable version');
    expect(modelDelegate.create).not.toHaveBeenCalled();
  });

  it('does not duplicate a model for the same training', async () => {
    modelDelegate.findFirst.mockResolvedValue(
      makeModel({ id: 'trained-model', trainingId: 'training-1' }),
    );

    const result = await service.createFromTraining({
      config: {},
      id: 'training-1',
      organizationId: 'org-1',
    } as never);

    expect(result.id).toBe('trained-model');
    expect(modelDelegate.create).not.toHaveBeenCalled();
  });

  it('promotes exact Crun credit contracts without fabricating a USD rate', async () => {
    const entry = CRUN_IMAGE_MANIFEST[1];
    const contract = buildCrunContract(entry);
    modelDelegate.findFirst.mockResolvedValue(
      makeModel({
        provider: ModelProvider.CRUN,
        endpoint: entry.endpoint,
        key: entry.key,
        pendingProviderContractVersion: contract.version,
      }),
    );
    providerContractDelegate.findUnique.mockResolvedValue({
      id: 'crun-contract',
      inputSchema: contract,
      openapi: entry.openapi,
      pricing: CRUN_PRICING_SNAPSHOT,
      mappingStatus: 'supported',
      pricingType: 'per-request',
      schemaFamily: 'crun-image-v1',
      unitPriceMicros: null,
      version: contract.version,
    });
    modelDelegate.update.mockResolvedValue(
      makeModel({
        provider: ModelProvider.CRUN,
        providerInputSchema: contract,
        reviewedProviderContractVersion: contract.version,
      }),
    );
    const result = await service.approveRegistryModel(
      'model-1',
      {},
      'operator-1',
    );
    const patch = modelDelegate.update.mock.calls[0][0].data;
    expect(patch).toMatchObject({
      maxOutputs: 4,
      maxReferences: 14,
      isBatchSupported: false,
      defaultAspectRatio: '16:9',
      reviewedProviderContractVersion: contract.version,
    });
    expect(patch).not.toHaveProperty('providerCostUsd');
    expect(result).toHaveProperty(
      'inputControls.fields.resolution.default',
      '2K',
    );
    expect(
      (result as unknown as { inputControls: unknown })?.inputControls,
    ).not.toHaveProperty('serverOverrides');
  });

  it.each(CRUN_VIDEO_MANIFEST)(
    'promotes the reviewed video contract $endpoint with its safe projection',
    async (entry) => {
      const contract = buildCrunContract(entry);
      modelDelegate.findFirst.mockResolvedValue(
        makeModel({
          provider: ModelProvider.CRUN,
          category: ModelCategory.VIDEO,
          endpoint: entry.endpoint,
          key: entry.key,
          pendingProviderContractVersion: contract.version,
        }),
      );
      providerContractDelegate.findUnique.mockResolvedValue({
        id: 'video-contract',
        inputSchema: contract,
        openapi: entry.openapi,
        pricing: getCrunPricingSnapshot(entry),
        mappingStatus: 'supported',
        pricingType: 'per-request',
        schemaFamily: entry.schemaFamily,
        unitPriceMicros: null,
        version: contract.version,
      });
      modelDelegate.update.mockResolvedValue(
        makeModel({
          provider: ModelProvider.CRUN,
          category: ModelCategory.VIDEO,
          providerInputSchema: contract,
          reviewedProviderContractVersion: contract.version,
        }),
      );
      const result = await service.approveRegistryModel(
        'model-1',
        {},
        'operator-1',
      );
      expect(modelDelegate.update.mock.calls[0][0].data).toMatchObject({
        maxOutputs: 4,
        maxReferences: entry.videoRules.referenceMode === 'none' ? 0 : 2,
        hasResolutionOptions: entry.endpoint === 'google/veo3-1-fast-t2v',
        isBatchSupported: false,
        reviewedProviderContractVersion: contract.version,
      });
      expect(result).toHaveProperty('inputControls.mediaKind', 'video');
      expect(result).toHaveProperty(
        'inputControls.videoRules.availableDurations',
        entry.videoRules.availableDurations,
      );
      expect(
        (result as unknown as { inputControls: unknown }).inputControls,
      ).not.toHaveProperty('serverOverrides');
    },
  );

  it('rejects a Crun candidate with a forged contract version', async () => {
    const entry = CRUN_IMAGE_MANIFEST[0];
    modelDelegate.findFirst.mockResolvedValue(
      makeModel({
        provider: ModelProvider.CRUN,
        endpoint: entry.endpoint,
        key: entry.key,
        pendingProviderContractVersion: 'forged',
      }),
    );
    providerContractDelegate.findUnique.mockResolvedValue({
      id: 'crun-contract',
      openapi: entry.openapi,
      mappingStatus: 'supported',
      pricingType: 'per-request',
      schemaFamily: 'crun-image-v1',
      unitPriceMicros: null,
      version: 'forged',
    });
    await expect(
      service.approveRegistryModel('model-1', {}, 'operator-1'),
    ).rejects.toThrow('version is invalid');
    expect(modelDelegate.update).not.toHaveBeenCalled();
  });

  it('promotes only a supported pending Fal contract into runtime fields', async () => {
    modelDelegate.findFirst.mockResolvedValue(
      makeModel({
        endpoint: 'fal-ai/modern-image/edit',
        pendingProviderContractVersion: 'sha256:candidate',
        provider: ModelProvider.FAL,
      }),
    );
    providerContractDelegate.findUnique.mockResolvedValue({
      id: 'contract-1',
      inputSchema: { required: ['prompt', 'image_urls'], type: 'object' },
      mappingStatus: 'supported',
      pricingType: 'flat',
      schemaFamily: 'image-edit-multi-v1',
      unitPriceMicros: 25_000n,
      version: 'sha256:candidate',
    });
    modelDelegate.update.mockResolvedValue(
      makeModel({
        providerCostUsd: 0.025,
        reviewedProviderContractVersion: 'sha256:candidate',
      }),
    );

    await service.approveRegistryModel('model-1', {}, 'operator-1');

    expect(modelDelegate.update).toHaveBeenCalledWith({
      data: expect.objectContaining({
        isActive: true,
        pendingProviderContractVersion: null,
        pricingType: 'flat',
        providerCostUsd: 0.025,
        providerInputSchema: {
          required: ['prompt', 'image_urls'],
          type: 'object',
        },
        providerSchemaFamily: 'image-edit-multi-v1',
        reviewedProviderContractVersion: 'sha256:candidate',
        reviewStatus: 'approved',
      }),
      where: {
        id: 'model-1',
        isDeleted: false,
        organizationId: null,
      },
    });
    expect(modelDelegate.update.mock.calls[0]?.[0].data.config).toEqual({
      owner: 'google',
    });
    expect(providerContractDelegate.update).toHaveBeenCalledWith({
      data: expect.objectContaining({
        reviewStatus: 'approved',
        reviewedBy: 'operator-1',
      }),
      where: { id: 'contract-1' },
    });
  });

  function structuredSeedanceContract() {
    return {
      id: 'contract-native',
      provider: ModelProvider.FAL,
      endpoint: 'bytedance/seedance-2.5/text-to-video',
      version: 'sha256:native',
      mappingStatus: 'supported',
      reviewStatus: 'pending',
      pricingType: 'conditional',
      schemaFamily: 'video-text-v1',
      unitPriceMicros: null,
      discoveredAt: new Date('2026-10-10T00:00:00.000Z'),
      lastSeenAt: new Date('2026-10-10T00:00:00.000Z'),
      inputSchema: {
        type: 'object',
        properties: {
          resolution: { type: 'string', enum: ['480p', '720p', '1080p'] },
        },
      },
      pricing: {
        currency: 'USD',
        source: 'fal-seedance-token-tariff',
        sourceUrl: 'https://fal.ai/models/bytedance/seedance-2.5/text-to-video',
        verifiedAt: '2026-10-10T00:00:00.000Z',
        rates: [
          {
            component: 'output',
            unit: 'video-token',
            unitPriceUsd: 0.0000214,
            when: { resolution: '720p' },
          },
        ],
      },
    };
  }
  it('approves a verified structured Seedance tariff without converting its absent scalar to free pricing', async () => {
    modelDelegate.findFirst.mockResolvedValue(
      makeModel({
        category: ModelCategory.VIDEO,
        provider: ModelProvider.FAL,
        endpoint: 'bytedance/seedance-2.5/text-to-video',
        pendingProviderContractVersion: 'sha256:native',
      }),
    );
    providerContractDelegate.findUnique.mockResolvedValue(
      structuredSeedanceContract(),
    );
    modelDelegate.update.mockResolvedValue(
      makeModel({ providerCostUsd: null }),
    );
    await service.approveRegistryModel('model-1', {}, 'operator-1');
    expect(modelDelegate.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          providerCostUsd: null,
          pricingType: 'conditional',
          reviewedProviderContractVersion: 'sha256:native',
        }),
      }),
    );
    expect(providerContractDelegate.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ reviewStatus: 'approved' }),
      }),
    );
  });
  it('leaves a pending OpenRouter list price for the pricing page when approving the model', async () => {
    modelDelegate.findFirst.mockResolvedValue(
      makeModel({
        category: ModelCategory.TEXT,
        endpoint: 'acme/chat',
        pendingProviderContractVersion: 'openrouter-token-rates:next',
        provider: ModelProvider.OPENROUTER,
        reviewedProviderContractVersion: 'ceiling',
      }),
    );
    providerContractDelegate.findUnique.mockResolvedValue({
      id: 'contract-1',
      pricing: { kind: 'openrouter-token-rates' },
      version: 'openrouter-token-rates:next',
    });
    modelDelegate.update.mockResolvedValue(makeModel());

    await service.approveRegistryModel('model-1', {}, 'operator-1');

    const data = modelDelegate.update.mock.calls.at(-1)?.[0]?.data;
    expect(data).not.toHaveProperty('pendingProviderContractVersion');
    expect(data).not.toHaveProperty('reviewedProviderContractVersion');
    expect(data).not.toHaveProperty('providerInputSchema');
    expect(providerContractDelegate.update).not.toHaveBeenCalled();
  });

  it('records the seed-owned fields an operator edits on a platform model', async () => {
    modelDelegate.findUnique.mockResolvedValue(
      makeModel({ operatorOverriddenFields: ['label'], organizationId: null }),
    );
    modelDelegate.update.mockResolvedValue(makeModel());
    await service.patch('model-1', {
      isActive: true,
      maxReferences: 14,
    });
    const data = modelDelegate.update.mock.calls.at(-1)?.[0]?.data;
    expect(data.operatorOverriddenFields).toEqual(['label', 'maxReferences']);
  });

  it('stores only the sizes the approved contract prices as the prompt-bar choices', async () => {
    modelDelegate.findFirst.mockResolvedValue(
      makeModel({
        category: ModelCategory.VIDEO,
        provider: ModelProvider.FAL,
        endpoint: 'bytedance/seedance-2.5/text-to-video',
        // A discovered row, not a catalogued one.
        key: 'fal-acme-video-9',
        pendingProviderContractVersion: 'sha256:native',
      }),
    );
    // The schema lists 480p, 720p and 1080p; only 720p has a reviewed rate.
    providerContractDelegate.findUnique.mockResolvedValue(
      structuredSeedanceContract(),
    );
    modelDelegate.update.mockResolvedValue(makeModel());
    await service.approveRegistryModel('model-1', {}, 'operator-1');
    const data = modelDelegate.update.mock.calls.at(-1)?.[0]?.data;
    expect(data.resolutions).toEqual(['720p']);
  });

  it('promotes both reviewed Replicate video rates with the observation date and frame controls', async () => {
    const key = 'kwaivgi/kling-v4.5-preview';
    const sourceUrl = `https://replicate.com/${key}`;
    const lastSeenAt = new Date('2026-12-24T23:30:00Z');
    const mapping = mapReplicateBillingTiers(
      ['480p', '1080p'].map((resolution, index) => ({
        criteria: [
          {
            title: 'model variant',
            type: 'equals',
            subtype: 'string',
            value: 'no-video-input',
          },
          {
            title: 'target resolution',
            type: 'equals',
            subtype: 'string',
            value: resolution,
          },
        ],
        prices: [
          {
            type: 'per-unit',
            metric: 'video_output_duration_seconds',
            price: index ? '$0.197' : '$0.049',
          },
        ],
      })),
      inputSchema.properties,
      key,
    );
    if (mapping.status !== 'ok') throw new Error(mapping.reason);
    const pricing = {
      currency: 'USD' as const,
      source: 'replicate-billing-config',
      sourceUrl,
      verifiedAt: lastSeenAt.toISOString(),
      rates: mapping.rates,
    };
    const row = makeModel({
      key,
      endpoint: key,
      category: ModelCategory.VIDEO,
      pendingProviderContractVersion: 'next',
    });
    modelDelegate.findFirst.mockResolvedValue(row);
    providerContractDelegate.findUnique.mockResolvedValue({
      id: 'contract',
      provider: ModelProvider.REPLICATE,
      endpoint: key,
      version: 'next',
      lastSeenAt,
      mappingStatus: 'supported',
      reviewStatus: 'pending',
      pricingType: 'conditional',
      unitPriceMicros: null,
      schemaFamily: 'replicate-video-v1',
      inputSchema,
      pricing,
    });
    modelDelegate.update.mockResolvedValue(row);
    await service.approveRegistryModel(
      'model-1',
      { hasSpeech: true, maxReferences: 1, isPublic: true },
      'operator',
    );
    const data = modelDelegate.update.mock.calls.at(-1)?.[0]?.data;
    expect(data).toMatchObject({
      operatorOverriddenFields: ['hasSpeech', 'maxReferences'],
      providerPricingSyncedAt: lastSeenAt,
      providerCostUsd: null,
      hasAudioToggle: false,
      hasSpeech: true,
      hasEndFrame: true,
      hasInterpolation: true,
      maxReferences: 1,
      defaultResolution: '1080p',
      resolutions: ['480p', '1080p'],
      durations: Array.from({ length: 43 }, (_, i) => i + 3),
    });
    expect(
      quoteReviewedProviderPricing(
        {
          ...pricing,
          version: 'next',
          reviewStatus: 'approved',
          isFree: false,
        },
        { duration: 10, outputs: 1, selectors: { resolution: '1080p' } },
        DEFAULT_GENERATION_MARGIN_MULTIPLIER,
      ),
    ).toMatchObject({ status: 'priced', providerCostUsd: 1.97, credits: 296 });
  });

  it('stores a Replicate schema with enums inlined from its OpenAPI document on approval', async () => {
    modelDelegate.findFirst.mockResolvedValue(
      makeModel({
        category: ModelCategory.VIDEO,
        provider: ModelProvider.REPLICATE,
        endpoint: 'alibaba/new-video',
        pendingProviderContractVersion: 'sha256:refs',
      }),
    );
    providerContractDelegate.findUnique.mockResolvedValue({
      ...structuredSeedanceContract(),
      endpoint: 'alibaba/new-video',
      inputSchema: {
        properties: {
          resolution: {
            allOf: [{ $ref: '#/components/schemas/resolution' }],
            default: '720p',
          },
        },
        type: 'object',
      },
      openapi: {
        components: {
          schemas: {
            resolution: { enum: ['480p', '720p'], type: 'string' },
          },
        },
      },
      provider: ModelProvider.REPLICATE,
      schemaFamily: 'replicate-video-v1',
      version: 'sha256:refs',
    });
    modelDelegate.update.mockResolvedValue(makeModel());
    await service.approveRegistryModel('model-1', {}, 'operator-1');
    const data = modelDelegate.update.mock.calls.at(-1)?.[0]?.data;
    expect(data.providerInputSchema).toEqual({
      properties: {
        resolution: { default: '720p', enum: ['480p', '720p'], type: 'string' },
      },
      type: 'object',
    });
  });
  it.each([
    'valid',
    'seeded-flat-row',
    'missing-contract',
    'wrong-version',
    'wrong-endpoint',
    'stale',
    'future-refresh',
    'zero-rate',
    'missing-selector',
    'pending-review',
  ] as const)(
    'projects validated conditional pricing availability: %s',
    async (caseName) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-10-10T01:00:00.000Z'));
      try {
        const contract = {
          ...structuredSeedanceContract(),
          reviewStatus: 'approved',
        };
        const model = makeModel({
          category: ModelCategory.VIDEO,
          provider: ModelProvider.FAL,
          key: contract.endpoint,
          endpoint: contract.endpoint,
          isActive: false,
          isFree: false,
          cost: 0,
          costPerUnit: null,
          minCost: null,
          providerCostUsd: null,
          // A seeded row keeps its default pricing type; the reviewed rates
          // still price it.
          pricingType: caseName === 'seeded-flat-row' ? 'flat' : 'conditional',
          hasResolutionOptions: true,
          hasAudioToggle: caseName === 'missing-selector',
          providerInputSchema: contract.inputSchema,
          reviewedProviderContractVersion:
            caseName === 'wrong-version' ? 'another-version' : contract.version,
          pendingProviderContractVersion: null,
          reviewStatus: caseName === 'pending-review' ? 'pending' : 'approved',
          providerSyncStatus: 'fresh',
          providerPricingSyncedAt: new Date(
            caseName === 'stale'
              ? '2026-09-01T00:00:00Z'
              : caseName === 'future-refresh'
                ? '2026-10-11T00:00:00Z'
                : '2026-10-10T00:00:00Z',
          ),
          providerContracts: caseName === 'missing-contract' ? [] : [contract],
        });
        if (caseName === 'zero-rate')
          contract.pricing.rates[0].unitPriceUsd = 0;
        if (caseName === 'wrong-endpoint') contract.endpoint = 'another/model';
        modelDelegate.findFirst.mockResolvedValue(model);
        const row = await service.findOne({
          id: 'model-1',
          organizationId: 'org-1',
        });
        expect(row).toMatchObject({
          cost: 0,
          providerCostUsd: null,
          isActive: false,
          hasReviewedPricing:
            caseName === 'valid' || caseName === 'seeded-flat-row',
        });
        expect(modelDelegate.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            include: {
              providerOffers: {
                select: { executionModel: { select: { key: true } } },
              },
              providerContracts: expect.objectContaining({
                select: expect.objectContaining({
                  pricing: true,
                  version: true,
                  endpoint: true,
                }),
              }),
            },
            where: expect.objectContaining({ isDeleted: false }),
          }),
        );
      } finally {
        vi.useRealTimers();
      }
    },
  );
  it.each(['identity', 'version', 'currency', 'rate', 'source'] as const)(
    'rejects a scalar-free structured tariff with invalid %s evidence',
    async (invalid) => {
      const contract = structuredSeedanceContract();
      if (invalid === 'identity') contract.endpoint = 'another/model';
      if (invalid === 'version') contract.version = 'sha256:another';
      if (invalid === 'currency') contract.pricing.currency = 'EUR';
      if (invalid === 'rate') contract.pricing.rates[0].unitPriceUsd = 0;
      if (invalid === 'source') contract.pricing.sourceUrl = '';
      modelDelegate.findFirst.mockResolvedValue(
        makeModel({
          category: ModelCategory.VIDEO,
          provider: ModelProvider.FAL,
          endpoint: 'bytedance/seedance-2.5/text-to-video',
          pendingProviderContractVersion: 'sha256:native',
        }),
      );
      providerContractDelegate.findUnique.mockResolvedValue(contract);
      await expect(
        service.approveRegistryModel('model-1', {}, 'operator-1'),
      ).rejects.toThrow('quarantined and cannot be activated');
      expect(modelDelegate.update).not.toHaveBeenCalled();
    },
  );

  it('blocks activation of a quarantined Fal contract', async () => {
    modelDelegate.findFirst.mockResolvedValue(
      makeModel({
        endpoint: 'fal-ai/token-priced',
        pendingProviderContractVersion: 'sha256:unsupported',
        provider: ModelProvider.FAL,
      }),
    );
    providerContractDelegate.findUnique.mockResolvedValue({
      id: 'contract-unsupported',
      mappingStatus: 'quarantined',
      pricingType: null,
      schemaFamily: 'image-text-v1',
      unitPriceMicros: null,
      version: 'sha256:unsupported',
    });

    await expect(
      service.approveRegistryModel('model-1', {}, 'operator-1'),
    ).rejects.toThrow('quarantined and cannot be activated');
    expect(modelDelegate.update).not.toHaveBeenCalled();
    expect(providerContractDelegate.update).not.toHaveBeenCalled();
  });

  it('blocks a reviewed Fal schema family that does not match the model category', async () => {
    modelDelegate.findFirst.mockResolvedValue(
      makeModel({
        category: ModelCategory.IMAGE,
        endpoint: 'fal-ai/video-contract-on-image-model',
        pendingProviderContractVersion: 'sha256:wrong-media',
        provider: ModelProvider.FAL,
      }),
    );
    providerContractDelegate.findUnique.mockResolvedValue({
      id: 'contract-wrong-media',
      inputSchema: { required: ['prompt'], type: 'object' },
      mappingStatus: 'supported',
      pricingType: 'per-second',
      schemaFamily: 'video-text-v1',
      unitPriceMicros: 25_000n,
      version: 'sha256:wrong-media',
    });

    await expect(
      service.approveRegistryModel('model-1', {}, 'operator-1'),
    ).rejects.toThrow('does not match the model category');
    expect(modelDelegate.update).not.toHaveBeenCalled();
    expect(providerContractDelegate.update).not.toHaveBeenCalled();
  });

  it('promotes a supported Replicate contract into the reviewed runtime projection', async () => {
    modelDelegate.findFirst.mockResolvedValue(
      makeModel({
        pendingProviderContractVersion: 'sha256:replicate-candidate',
      }),
    );
    providerContractDelegate.findUnique.mockResolvedValue({
      id: 'replicate-contract',
      inputSchema: {
        properties: { prompt: { type: 'string' } },
        required: ['prompt'],
        type: 'object',
      },
      mappingStatus: 'supported',
      pricingType: 'per-request',
      schemaFamily: 'replicate-image-v1',
      unitPriceMicros: 40_000n,
      version: 'sha256:replicate-candidate',
    });
    modelDelegate.update.mockResolvedValue(makeModel());

    await service.approveRegistryModel('model-1', {}, 'operator-1');

    expect(modelDelegate.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          providerCostUsd: 0.04,
          providerInputSchema: expect.objectContaining({
            required: ['prompt'],
          }),
          providerSchemaFamily: 'replicate-image-v1',
          reviewedProviderContractVersion: 'sha256:replicate-candidate',
        }),
      }),
    );
  });

  it('refuses to activate a draft with no approved rate and no pending rate', async () => {
    modelDelegate.findFirst.mockResolvedValue(
      makeModel({
        cost: 1445,
        endpoint: 'recraft-ai/recraft-v3',
        isActive: false,
        isFree: false,
        pendingProviderContractVersion: null,
        provider: ModelProvider.REPLICATE,
        reviewedProviderContractVersion: null,
      }),
    );

    await expect(
      service.approveRegistryModel('model-1', {}, 'operator-1'),
    ).rejects.toThrow('no approved provider rate');
    expect(modelDelegate.update).not.toHaveBeenCalled();
  });

  it('blocks a Replicate contract whose detected category does not match', async () => {
    modelDelegate.findFirst.mockResolvedValue(
      makeModel({
        pendingProviderContractVersion: 'sha256:replicate-video',
      }),
    );
    providerContractDelegate.findUnique.mockResolvedValue({
      id: 'replicate-video-contract',
      inputSchema: { type: 'object' },
      mappingStatus: 'supported',
      pricingType: 'per-second',
      schemaFamily: 'replicate-video-v1',
      unitPriceMicros: 250_000n,
      version: 'sha256:replicate-video',
    });

    await expect(
      service.approveRegistryModel('model-1', {}, 'operator-1'),
    ).rejects.toThrow('does not match the model category');
  });
});
