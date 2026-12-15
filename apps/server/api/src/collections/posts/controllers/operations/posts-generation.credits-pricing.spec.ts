import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { ModelDocument } from '@api/collections/models/schemas/model.schema';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import { projectModelBillablePricingProfile } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import { PostsGenerationController } from '@api/collections/posts/controllers/operations/posts-generation.controller';
import { PostsThreadDraftController } from '@api/collections/posts/controllers/operations/posts-thread-draft.controller';
import { DEFAULT_MINI_TEXT_MODEL } from '@api/constants/default-mini-text-model.constant';
import {
  CreditsGuard,
  type CreditsGuardRequest,
} from '@api/helpers/guards/credits/credits.guard';
import { TextTaskModelGuard } from '@api/helpers/guards/credits/text-task-model.guard';
import type { ByokService } from '@api/services/byok/byok.service';
import { isOpenRouterTextModel } from '@api/services/integrations/openrouter/openrouter-model.util';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { runtimeSettingsMock } from '@api-test/helpers/runtime-settings.mock';
import { ByokProvider, ModelProvider } from '@genfeedai/contracts';
import {
  getModelCatalogForDeployment,
  LLM_DEFAULTS,
  type ModelCatalogSeedEntry,
} from '@genfeedai/contracts/constants';
import type { ModelBillablePricingProfile } from '@genfeedai/contracts/interfaces';
import { testId } from '@helpers/testing/test-id.helper';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import {
  type ExecutionContext,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

const orgId = testId('org');

const loggerService = createMockLogger();

function catalogRow(key: string): ModelCatalogSeedEntry {
  const rows = getModelCatalogForDeployment(true).filter(
    (entry) => entry.key === key,
  );
  expect(rows).toHaveLength(1);
  return rows[0] as ModelCatalogSeedEntry;
}

/** The registry row exactly as ModelCatalogSeedService writes it, plus optional overrides. */
function registryRow(
  entry: ModelCatalogSeedEntry,
  overrides: Partial<
    Pick<ModelCatalogSeedEntry, 'cost' | 'isActive' | 'provider'>
  > = {},
): ModelDocument {
  return {
    cost: entry.cost,
    costPerUnit: entry.costPerUnit ?? null,
    endpoint: entry.endpoint ?? entry.key,
    isActive: entry.isActive,
    isDeleted: false,
    isFree: entry.isFree ?? false,
    key: entry.key,
    label: entry.label,
    minCost: entry.minCost ?? null,
    pricingType: entry.pricingType ?? null,
    provider: entry.provider,
    providerCostUsd: entry.providerCostUsd ?? null,
    ...overrides,
  } as unknown as ModelDocument;
}

function billingProfile(row: ModelDocument): ModelBillablePricingProfile {
  return projectModelBillablePricingProfile(
    {
      cost: row.cost,
      costPerUnit: row.costPerUnit ?? null,
      endpoint: row.endpoint ?? row.key,
      hasAudioToggle: false,
      hasResolutionOptions: false,
      isActive: row.isActive,
      isDeleted: row.isDeleted ?? false,
      isFree: row.isFree ?? false,
      key: row.key,
      minCost: row.minCost ?? null,
      pendingProviderContractVersion: null,
      pricingType: row.pricingType ?? null,
      provider: row.provider,
      providerCostUsd: row.providerCostUsd ?? null,
      providerInputSchema: null,
      reviewedProviderContractVersion: null,
    },
    [],
  );
}

/** Runs the route's own metadata through its two guards, as Nest does. */
async function admitRoute(
  guard: CreditsGuard,
  request: CreditsGuardRequest,
  handler: (...args: never[]) => unknown,
  model = testTextTaskModel(),
): Promise<boolean> {
  const context = {
    getClass: () => Object,
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  await new TextTaskModelGuard(
    { post: { findFirst: vi.fn().mockResolvedValue(null) } } as never,
    new Reflector(),
    model,
  ).canActivate(context);
  return guard.canActivate(context);
}

function buildGuard(row: ModelDocument | null): {
  byokService: { resolveApiKey: ReturnType<typeof vi.fn> };
  guard: CreditsGuard;
} {
  const modelsService = {
    findBillablePricingProfile: vi.fn(async (key: string) =>
      row && row.key === key ? billingProfile(row) : null,
    ),
    findOne: vi.fn(async ({ key }: { key: string }) =>
      row && row.key === key ? row : null,
    ),
  };
  const byokService = { resolveApiKey: vi.fn().mockResolvedValue(undefined) };
  const creditsUtilsService = {
    checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(true),
    getOrganizationCreditsBalance: vi.fn().mockResolvedValue(100),
    reserveCredits: vi
      .fn()
      .mockImplementation((input: { amount: number; metadata?: unknown }) =>
        Promise.resolve({
          amount: input.amount,
          id: 'reservation-1',
          metadata: input.metadata,
          status: 'RESERVED',
        }),
      ),
  };

  return {
    byokService,
    guard: new CreditsGuard(
      runtimeSettingsMock(asConfigService({ get: vi.fn() })),
      new Reflector(),
      creditsUtilsService as unknown as CreditsUtilsService,
      modelsService as unknown as ModelsService,
      byokService as unknown as ByokService,
      loggerService,
      new ModelCreditQuoteService(modelsService as unknown as ModelsService),
    ),
  };
}

function buildRequest(): CreditsGuardRequest {
  return {
    body: { data: { attributes: { prompt: 'Make it punchier' } } },
    params: {},
    user: { id: 'user-1', organizationId: orgId, userId: 'user-1' },
  } as unknown as CreditsGuardRequest;
}

describe('POST /posts/:postId/enhancements credits pricing', () => {
  const seededRow = registryRow(catalogRow(DEFAULT_MINI_TEXT_MODEL));
  const { draftThread } = PostsThreadDraftController.prototype;
  const { enhancePost, expandToThread } = PostsGenerationController.prototype;

  it.each([
    ['enhancePost', enhancePost, DEFAULT_MINI_TEXT_MODEL],
    ['expandToThread', expandToThread, LLM_DEFAULTS.contentWriting],
    ['draftThread', draftThread, LLM_DEFAULTS.contentWriting],
  ])(
    'prices %s on the model it dispatches when nothing is saved',
    async (_name, handler, modelKey) => {
      const row = registryRow(catalogRow(modelKey));
      const { byokService, guard } = buildGuard(row);
      const request = buildRequest();

      await expect(admitRoute(guard, request, handler)).resolves.toBe(true);

      expect(isOpenRouterTextModel(modelKey)).toBe(true);
      expect(byokService.resolveApiKey).toHaveBeenCalledWith(
        orgId,
        ByokProvider.OPENROUTER,
      );
      expect(request.creditsConfig).toMatchObject({
        amount: row.cost,
        modelKey,
        modelQuote: {
          credits: row.cost,
          modelKey,
          provider: ModelProvider.OPENROUTER,
        },
      });
      expect(row.cost).toBeGreaterThan(0);
    },
  );

  it('prices the saved rewriting model and ignores a model named in the body', async () => {
    const row = registryRow(catalogRow(LLM_DEFAULTS.contentWriting));
    const { guard } = buildGuard(row);
    const request = buildRequest();
    request.body.data.attributes.model = DEFAULT_MINI_TEXT_MODEL;

    await admitRoute(
      guard,
      request,
      enhancePost,
      testTextTaskModel({ rewriting: row.key }),
    );

    expect(request.creditsConfig).toMatchObject({
      modelKey: row.key,
      modelQuote: { modelKey: row.key },
    });
  });

  it('refuses to price a task route whose model was not resolved', async () => {
    const { guard } = buildGuard(seededRow);
    const request = buildRequest();
    request.body.data.attributes.model = DEFAULT_MINI_TEXT_MODEL;

    await expect(
      guard.canActivate({
        getClass: () => Object,
        getHandler: () => enhancePost,
        switchToHttp: () => ({ getRequest: () => request }),
      } as unknown as ExecutionContext),
    ).rejects.toThrow('No model was resolved');
    expect(request.creditsConfig).toBeUndefined();
  });

  describe('regressions', () => {
    it('answers PRICING_UNAVAILABLE when the registry row is the uncurated media-catalog placeholder', async () => {
      // The media pass seeded this key inactive at cost 0, which produced the
      // 0.2.7 production 503 before the product-text row was curated.
      const { guard } = buildGuard(
        registryRow(catalogRow(DEFAULT_MINI_TEXT_MODEL), {
          cost: 0,
          isActive: false,
        }),
      );

      await expect(
        admitRoute(guard, buildRequest(), enhancePost),
      ).rejects.toMatchObject({
        response: { code: 'PRICING_UNAVAILABLE' },
        status: 503,
      });
    });

    it('rejects a tariff whose provider differs from the provider the quote is requested for', async () => {
      const modelsService = {
        findBillablePricingProfile: vi.fn(async () =>
          billingProfile(seededRow),
        ),
      };
      const quote = new ModelCreditQuoteService(
        modelsService as unknown as ModelsService,
      );

      await expect(
        quote.quoteSnapshotByKey(DEFAULT_MINI_TEXT_MODEL, {
          organizationId: orgId,
          provider: ModelProvider.REPLICATE,
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(
        quote.quoteSnapshotByKey(DEFAULT_MINI_TEXT_MODEL, {
          organizationId: orgId,
          provider: ModelProvider.OPENROUTER,
        }),
      ).resolves.toMatchObject({ credits: seededRow.cost });
    });
  });
});
