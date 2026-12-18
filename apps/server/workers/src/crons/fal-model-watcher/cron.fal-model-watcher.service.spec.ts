import { ModelsService } from '@api/collections/models/services/models.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ModelLifecycle, ModelProvider } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@workers/config/config.service';
import { CronFalModelWatcherService } from '@workers/crons/fal-model-watcher/cron.fal-model-watcher.service';
import { FalPlatformClient } from '@workers/crons/fal-model-watcher/fal-platform.client';
import type { IFalModel } from '@workers/interfaces/model-discovery.interface';
import { FalModelContractSyncService } from '@workers/services/fal-model-contract-sync.service';
import { ModelDiscoveryService } from '@workers/services/model-discovery.service';
import type { Mocked } from 'vitest';

describe('CronFalModelWatcherService', () => {
  let service: CronFalModelWatcherService;
  let modelsService: {
    prisma: { model: { findMany: ReturnType<typeof vi.fn> } };
  };
  let falContractSyncService: {
    recordFailure: ReturnType<typeof vi.fn>;
    synchronizeModel: ReturnType<typeof vi.fn>;
  };
  let falPlatformClient: {
    estimatePricing: ReturnType<typeof vi.fn>;
    fetchModels: ReturnType<typeof vi.fn>;
    fetchPricing: ReturnType<typeof vi.fn>;
    isListedActive: ReturnType<typeof vi.fn>;
    listActiveByCategory: ReturnType<typeof vi.fn>;
  };
  let modelDiscoveryService: { createDraftModel: ReturnType<typeof vi.fn> };
  let configService: Mocked<ConfigService>;
  let loggerService: Mocked<LoggerService>;
  let activityRecorder: { dispatch: ReturnType<typeof vi.fn> };

  /** The unreadable entries on the scan cards handed to the outbox. */
  const unreadableOnCards = () =>
    activityRecorder.dispatch.mock.calls.flatMap(
      (call) =>
        call[0].messages[0].message.payload.unreadable as Array<{
          code: string;
          modelKey: string;
          reason: string;
        }>,
    );

  /** Operator-approved fal rows already in the registry. */
  const registryRows = [
    {
      endpoint: 'fal-ai/flux/dev',
      id: 'model-1',
      isActive: true,
      isFree: false,
      key: 'fal-ai/flux/dev',
      provider: ModelProvider.FAL,
      reviewedProviderContractVersion: null,
    },
    {
      endpoint: 'minimax/h3-max/text-to-video',
      id: 'model-2',
      isActive: true,
      isFree: false,
      key: 'fal/minimax/h3-max/text-to-video',
      provider: ModelProvider.FAL,
      reviewedProviderContractVersion: null,
    },
  ];

  const falModel = (endpoint: string, status = 'active'): IFalModel => ({
    endpoint_id: endpoint,
    metadata: { category: 'text-to-video', status },
  });

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CronFalModelWatcherService,
        {
          provide: ModelsService,
          useValue: {
            prisma: {
              model: { findMany: vi.fn().mockResolvedValue(registryRows) },
            },
          },
        },
        {
          provide: ConfigService,
          useValue: { get: vi.fn().mockReturnValue('test-fal-key') },
        },
        {
          provide: FalPlatformClient,
          useValue: {
            fetchModels: vi.fn().mockResolvedValue([]),
            estimatePricing: vi.fn().mockResolvedValue([]),
            fetchPricing: vi.fn().mockResolvedValue([]),
            isListedActive: vi.fn().mockResolvedValue(false),
            listActiveByCategory: vi.fn().mockResolvedValue([]),
          },
        },
        {
          provide: ModelDiscoveryService,
          useValue: { createDraftModel: vi.fn() },
        },
        {
          provide: FalModelContractSyncService,
          useValue: {
            recordFailure: vi.fn().mockResolvedValue(undefined),
            synchronizeModel: vi.fn().mockResolvedValue({
              drifted: false,
              quarantined: false,
              version: 'sha256:candidate',
            }),
          },
        },
        {
          provide: ActivityRecorderService,
          useValue: { dispatch: vi.fn().mockResolvedValue(undefined) },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
      ],
    }).compile();

    service = module.get(CronFalModelWatcherService);
    modelsService = module.get(
      ModelsService,
    ) as unknown as typeof modelsService;
    falContractSyncService = module.get(
      FalModelContractSyncService,
    ) as unknown as typeof falContractSyncService;
    falPlatformClient = module.get(
      FalPlatformClient,
    ) as unknown as typeof falPlatformClient;
    modelDiscoveryService = module.get(
      ModelDiscoveryService,
    ) as unknown as typeof modelDiscoveryService;
    configService = module.get(ConfigService);
    activityRecorder = module.get(ActivityRecorderService);
    loggerService = module.get(LoggerService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('drafting new fal models', () => {
    const recently = () => new Date(Date.now() - 86_400_000).toISOString();
    const listed = (
      endpoint: string,
      overrides: Record<string, unknown> = {},
    ): IFalModel => ({
      endpoint_id: endpoint,
      metadata: {
        category: 'text-to-image',
        description: 'A new image model',
        display_name: 'Fresh Image',
        status: 'active',
        updated_at: recently(),
        ...overrides,
      },
    });
    const draftedInputs = () =>
      modelDiscoveryService.createDraftModel.mock.calls.map(
        (call) => call[0] as Record<string, unknown>,
      );

    beforeEach(() => {
      modelDiscoveryService.createDraftModel.mockImplementation(
        async (input: { endpoint: string }) => ({
          id: `draft-${input.endpoint}`,
          key: input.endpoint,
        }),
      );
    });

    it('drafts a recently updated endpoint the registry lacks, once, as a pending draft', async () => {
      falPlatformClient.listActiveByCategory.mockImplementation(
        async (category: string) =>
          category === 'text-to-image'
            ? [
                listed('fal-ai/fresh-image'),
                // Already in the registry: never drafted again.
                listed('fal-ai/flux/dev'),
              ]
            : [],
      );

      const summary = await service.refreshRegistryModels();

      expect(draftedInputs()).toHaveLength(1);
      expect(draftedInputs()[0]).toMatchObject({
        category: 'image',
        endpoint: 'fal-ai/fresh-image',
        label: 'Fresh Image',
        owner: 'fal-ai',
        provider: ModelProvider.FAL,
      });
      expect(summary.draftsCreated).toBe(1);
      expect(summary.report.newDrafts.map((draft) => draft.modelKey)).toEqual([
        'fal-ai/fresh-image',
      ]);
    });

    it("links a draft to the provider's own page, not to its registry key", async () => {
      modelDiscoveryService.createDraftModel.mockImplementation(
        async (input: { endpoint: string }) => ({
          id: `draft-${input.endpoint}`,
          key: `fal/${input.endpoint}`,
        }),
      );
      falPlatformClient.listActiveByCategory.mockImplementation(
        async (category: string) =>
          category === 'text-to-image'
            ? [
                listed('recraft/v4.1/flash/v2/text-to-image', {
                  model_url:
                    'https://fal.ai/models/recraft/v4.1/flash/v2/text-to-image',
                }),
              ]
            : [],
      );

      const summary = await service.refreshRegistryModels();

      expect(summary.report.newDrafts).toEqual([
        expect.objectContaining({
          modelKey: 'fal/recraft/v4.1/flash/v2/text-to-image',
          sourceUrl:
            'https://fal.ai/models/recraft/v4.1/flash/v2/text-to-image',
        }),
      ]);
    });

    it('leaves out endpoints that are old, deprecated or in a category it cannot run', async () => {
      falPlatformClient.listActiveByCategory.mockResolvedValue([
        listed('fal-ai/old', {
          updated_at: new Date(Date.now() - 30 * 86_400_000).toISOString(),
        }),
        listed('fal-ai/retired', { status: 'deprecated' }),
        listed('fal-ai/trainer', { category: 'training' }),
      ]);

      const summary = await service.refreshRegistryModels();

      expect(draftedInputs()).toEqual([]);
      expect(summary.draftsCreated).toBe(0);
    });

    it('reports a category it cannot read and still refreshes the registry', async () => {
      falPlatformClient.listActiveByCategory.mockRejectedValue(
        new Error('fal down'),
      );

      const summary = await service.refreshRegistryModels();

      expect(summary.report.unreadable.map((entry) => entry.code)).toContain(
        'catalog_unreadable',
      );
      expect(falPlatformClient.fetchModels.mock.calls).toHaveLength(1);
    });
  });

  describe('refreshRegistryModels', () => {
    it('requests only the platform fal endpoints already in the registry', async () => {
      falPlatformClient.fetchModels.mockResolvedValueOnce([
        falModel('fal-ai/flux/dev'),
        falModel('minimax/h3-max/text-to-video'),
      ]);

      const result = await service.refreshRegistryModels();

      expect(modelsService.prisma.model.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            isDeleted: false,
            organizationId: null,
            provider: ModelProvider.FAL,
          },
        }),
      );
      expect(falPlatformClient.fetchModels).toHaveBeenCalledWith([
        'fal-ai/flux/dev',
        'minimax/h3-max/text-to-video',
      ]);
      expect(falPlatformClient.fetchPricing).toHaveBeenCalledWith([
        'fal-ai/flux/dev',
        'minimax/h3-max/text-to-video',
      ]);
      expect(falContractSyncService.synchronizeModel).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'model-2' }),
        expect.objectContaining({
          endpoint_id: 'minimax/h3-max/text-to-video',
        }),
        [],
        expect.any(Function),
        expect.any(Date),
      );
      expect(result).toMatchObject({
        draftsCreated: 0,
        errors: 0,
        newModelsFound: 0,
        providerContractsSynchronized: 2,
        totalPolled: 2,
      });
    });

    it('passes each endpoint its own observed prices', async () => {
      falPlatformClient.fetchModels.mockResolvedValueOnce([
        falModel('fal-ai/flux/dev'),
      ]);
      const price = {
        currency: 'USD',
        endpoint_id: 'fal-ai/flux/dev',
        unit: 'image',
        unit_price: 0.025,
      };
      falPlatformClient.fetchPricing.mockResolvedValueOnce([price]);

      await service.refreshRegistryModels();

      expect(falContractSyncService.synchronizeModel).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'model-1' }),
        expect.objectContaining({ endpoint_id: 'fal-ai/flux/dev' }),
        [price],
        expect.any(Function),
        expect.any(Date),
      );
    });

    it('records a fetch failure for a registry endpoint fal did not return', async () => {
      falPlatformClient.fetchModels.mockResolvedValueOnce([
        falModel('fal-ai/flux/dev'),
      ]);

      const result = await service.refreshRegistryModels();

      expect(result.errors).toBe(1);
      expect(falContractSyncService.recordFailure).toHaveBeenCalledWith(
        'model_fetch_failed',
        expect.any(Date),
        'model-2',
      );
      expect(activityRecorder.dispatch).toHaveBeenCalledTimes(1);
      expect(unreadableOnCards()).toEqual([
        expect.objectContaining({
          code: 'model_fetch_failed',
          modelKey: 'minimax/h3-max/text-to-video',
          reason: expect.stringContaining('The fal price refresh failed'),
        }),
      ]);
    });

    it('neither refreshes nor alerts for a retired registry row fal no longer serves', async () => {
      modelsService.prisma.model.findMany.mockResolvedValue([
        ...registryRows,
        {
          endpoint: 'fal-ai/seedance-2.0',
          id: 'model-retired',
          isActive: false,
          isFree: false,
          key: 'fal-ai/seedance-2.0',
          lifecycle: ModelLifecycle.RETIRED,
          provider: ModelProvider.FAL,
          reviewedProviderContractVersion: null,
        },
      ]);
      falPlatformClient.fetchModels.mockResolvedValueOnce([
        falModel('fal-ai/flux/dev'),
        falModel('minimax/h3-max/text-to-video'),
      ]);

      const result = await service.refreshRegistryModels();

      expect(falPlatformClient.fetchModels).toHaveBeenCalledWith([
        'fal-ai/flux/dev',
        'minimax/h3-max/text-to-video',
      ]);
      expect(result.errors).toBe(0);
      expect(activityRecorder.dispatch).not.toHaveBeenCalled();
    });

    it('does not claim an approved rate keeps charging for a row that never had one', async () => {
      falPlatformClient.fetchModels.mockResolvedValueOnce([
        falModel('fal-ai/flux/dev'),
      ]);

      await service.refreshRegistryModels();

      expect(unreadableOnCards()).toEqual([
        expect.objectContaining({
          reason: expect.stringContaining(
            'this model has no approved rate yet',
          ),
        }),
      ]);
    });

    it('keeps the approved-rate wording for a row with a reviewed contract', async () => {
      modelsService.prisma.model.findMany.mockResolvedValue([
        registryRows[0],
        {
          ...registryRows[1],
          reviewedProviderContractVersion: 'sha256:reviewed',
        },
      ]);
      falPlatformClient.fetchModels.mockResolvedValueOnce([
        falModel('fal-ai/flux/dev'),
      ]);

      await service.refreshRegistryModels();

      expect(unreadableOnCards()).toEqual([
        expect.objectContaining({
          reason: expect.stringContaining(
            'the last approved rate keeps charging',
          ),
        }),
      ]);
    });

    it('keeps the reviewed rate of an endpoint fal lists but cannot address', async () => {
      falPlatformClient.fetchModels.mockResolvedValueOnce([
        falModel('fal-ai/flux/dev'),
      ]);
      falPlatformClient.isListedActive.mockResolvedValueOnce(true);

      const result = await service.refreshRegistryModels();

      expect(falPlatformClient.isListedActive).toHaveBeenCalledWith(
        'minimax/h3-max/text-to-video',
      );
      expect(result.errors).toBe(0);
      expect(falContractSyncService.recordFailure).not.toHaveBeenCalled();
    });

    it('treats an endpoint fal marks deprecated as not refreshed', async () => {
      falPlatformClient.fetchModels.mockResolvedValueOnce([
        falModel('fal-ai/flux/dev', 'deprecated'),
        falModel('minimax/h3-max/text-to-video'),
      ]);

      await service.refreshRegistryModels();

      expect(falContractSyncService.synchronizeModel).toHaveBeenCalledTimes(1);
      expect(falContractSyncService.recordFailure).toHaveBeenCalledWith(
        'model_fetch_failed',
        expect.any(Date),
        'model-1',
      );
    });

    it('does not refresh from fal when the registry has no fal endpoints', async () => {
      modelsService.prisma.model.findMany.mockResolvedValue([]);

      const result = await service.refreshRegistryModels();

      expect(falPlatformClient.fetchModels).not.toHaveBeenCalled();
      expect(result.errors).toBe(0);
    });

    it('posts one card for a fal price change and a failed refresh', async () => {
      falPlatformClient.fetchModels.mockResolvedValueOnce([
        falModel('fal-ai/flux/dev'),
        falModel('minimax/h3-max/text-to-video'),
      ]);
      falContractSyncService.synchronizeModel.mockResolvedValueOnce({
        drifted: true,
        priceChange: {
          changes: [
            {
              component: 'output',
              newPriceUsd: 0.03,
              oldPriceUsd: 0.025,
              unit: 'output',
              variant: 'all variants',
            },
          ],
          modelKey: 'fal-ai/flux/dev',
          pendingRateHash: 'rates:sha256:fal',
          provider: 'fal',
          sourceUrl: 'https://api.fal.ai/v1/models/pricing',
        },
        quarantined: false,
        refreshFailure: {
          modelKey: 'fal-ai/flux/dev',
          provider: 'fal',
          reason: 'rates_unavailable:missing_pricing',
        },
        version: 'sha256:candidate',
      });

      const result = await service.refreshRegistryModels();

      expect(result.providerContractsDrifted).toBe(1);
      expect(activityRecorder.dispatch).toHaveBeenCalledTimes(1);
      const [message] = activityRecorder.dispatch.mock.calls[0][0].messages;
      expect(message.message.action).toBe('model_scan');
      expect(message.message.payload.priceChanges).toEqual([
        expect.objectContaining({
          modelKey: 'fal-ai/flux/dev',
          pendingRateHash: 'rates:sha256:fal',
        }),
      ]);
      expect(unreadableOnCards()).toEqual([
        expect.objectContaining({ modelKey: 'fal-ai/flux/dev' }),
      ]);
    });

    it('keeps refreshing after one endpoint throws', async () => {
      falPlatformClient.fetchModels.mockResolvedValueOnce([
        falModel('fal-ai/flux/dev'),
        falModel('minimax/h3-max/text-to-video'),
      ]);
      falContractSyncService.synchronizeModel.mockRejectedValueOnce(
        new Error('boom'),
      );

      const result = await service.refreshRegistryModels();

      expect(result.errors).toBe(1);
      expect(result.providerContractsSynchronized).toBe(1);
      expect(falContractSyncService.recordFailure).toHaveBeenCalledWith(
        'contract_sync_failed',
        expect.any(Date),
        'model-1',
      );
    });

    it('soft-fails when FAL_API_KEY is not configured', async () => {
      configService.get.mockReturnValue(undefined as unknown as string);

      const result = await service.refreshRegistryModels();

      expect(falPlatformClient.fetchModels).not.toHaveBeenCalled();
      expect(result.totalPolled).toBe(0);
      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('FAL_API_KEY not configured'),
      );
    });

    it('records one provider-wide failure when the fal request fails', async () => {
      falPlatformClient.fetchModels.mockRejectedValueOnce(
        new Error('Fal platform request failed after 3 attempts (400)'),
      );

      const result = await service.refreshRegistryModels();

      expect(result.errors).toBe(1);
      expect(falContractSyncService.recordFailure).toHaveBeenCalledWith(
        'fal_sync_failed',
        expect.any(Date),
      );
      expect(activityRecorder.dispatch).toHaveBeenCalledTimes(1);
      expect(unreadableOnCards()).toEqual([
        expect.objectContaining({
          code: 'fal_sync_failed',
          modelKey: 'provider:fal',
        }),
      ]);
    });
  });
});
