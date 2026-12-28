import {
  buildModelPriceHistory,
  buildPublicModelProviders,
  normalizePriceObservationRow,
  type OfferSourceSnapshot,
} from '@api/collections/models/utils/model-price-history.util';
import { withoutUnpriceableModels } from '@api/collections/models/utils/model-pricing-attention.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  AssetScope,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import { modelSlugFromKey } from '@genfeedai/contracts/constants';
import type {
  PublicModelDetail,
  PublicModelSampleOutput,
} from '@genfeedai/contracts/interfaces';
import {
  getRuntimeMarginMultiplier,
  resolveLiveModelCreditPricing,
} from '@genfeedai/pricing';
import { getTenantContext } from '@libs/prisma/tenant-context';
import { traced } from '@libs/tracing/traced';

const PUBLIC_CATALOG_MODEL_LIMIT = 500;
const PROVIDER_ROUTING_SETTINGS_LIMIT = 100;
const PRICE_OBSERVATION_HISTORY_LIMIT = 180;
const PUBLIC_SAMPLE_OUTPUTS_LIMIT = 12;

const VISUAL_MODEL_CATEGORIES = new Set([
  'image',
  'image-edit',
  'video',
  'video-edit',
]);

/** Public outputs of a model: the newest highlighted ones first. */
export const findPublicSampleOutputs = traced(
  'findPublicSampleOutputs',
  async (
    prisma: PrismaService,
    category: string,
    modelKeys: readonly string[],
    fallbackModelKey: string,
    limit = PUBLIC_SAMPLE_OUTPUTS_LIMIT,
  ): Promise<PublicModelSampleOutput[]> => {
    if (
      !VISUAL_MODEL_CATEGORIES.has(category.toLowerCase()) ||
      !prisma.ingredient?.findMany ||
      modelKeys.length === 0
    ) {
      return [];
    }

    // Inside a workspace request the tenant guard wants to know whose request it
    // is. This names the workspace; `scope: PUBLIC` below still decides the rows.
    const tenantId = getTenantContext()?.organizationId;
    // tenant-scope-ignore: strictly scoped to AssetScope.PUBLIC, GENERATED, non-deleted visual outputs
    const rows = await prisma.ingredient.findMany({
      include: {
        metadata: {
          select: {
            duration: true,
            height: true,
            model: true,
            width: true,
          },
        },
        prompt: {
          select: {
            original: true,
          },
        },
      },
      orderBy: [{ isHighlighted: 'desc' }, { createdAt: 'desc' }],
      take: limit,
      where: {
        ...(tenantId
          ? {
              AND: [
                {
                  OR: [
                    { organizationId: tenantId },
                    { scope: AssetScope.PUBLIC },
                  ],
                },
              ],
            }
          : {}),
        category: {
          in: [IngredientCategory.IMAGE, IngredientCategory.VIDEO],
        },
        isDeleted: false,
        OR: [
          { modelUsed: { in: [...modelKeys] } },
          { metadata: { is: { model: { in: [...modelKeys] } } } },
        ],
        s3Key: { not: null },
        scope: AssetScope.PUBLIC,
        status: IngredientStatus.GENERATED,
      },
    });

    const outputs: PublicModelSampleOutput[] = [];
    for (const row of rows) {
      if (
        row.category !== IngredientCategory.IMAGE &&
        row.category !== IngredientCategory.VIDEO
      ) {
        continue;
      }
      const cdnUrl =
        'cdnUrl' in row && typeof row.cdnUrl === 'string' ? row.cdnUrl : null;
      const thumbnailUrl =
        'thumbnailUrl' in row && typeof row.thumbnailUrl === 'string'
          ? row.thumbnailUrl
          : null;
      const rawPrompt = row.generationPrompt ?? row.prompt?.original ?? null;
      const prompt = rawPrompt?.trim() ? rawPrompt.trim() : null;
      outputs.push({
        category: row.category,
        cdnUrl,
        createdAt: row.createdAt.toISOString(),
        duration: row.metadata?.duration ?? null,
        height: row.metadata?.height ?? null,
        id: row.id,
        modelKey: row.modelUsed ?? row.metadata?.model ?? fallbackModelKey,
        prompt,
        thumbnailUrl,
        width: row.metadata?.width ?? null,
      });
    }
    return outputs;
  },
);

/**
 * Look up a single public platform model by slug or key, assembling its live
 * multi-provider offers, active promotions, and chronological price history.
 */
export const findPublicModelDetailBySlug = traced(
  'findPublicModelDetailBySlug',
  async (
    prisma: PrismaService,
    slugOrKey: string,
  ): Promise<PublicModelDetail | null> => {
    const normalized = slugOrKey.trim().toLowerCase();
    if (!normalized) return null;

    const where = await withoutUnpriceableModels(prisma, {
      isActive: true,
      isDeleted: false,
      isLegacy: false,
      isProviderVariant: false,
      isPublic: true,
      organizationId: null,
    });
    // tenant-scope-ignore: anonymous detail lookup is restricted to active global public models in `where`
    const candidates = await prisma.model.findMany({
      select: { id: true, key: true },
      take: PUBLIC_CATALOG_MODEL_LIMIT,
      where,
    });
    const matched = candidates.find(
      (candidate) =>
        candidate.key.toLowerCase() === normalized ||
        modelSlugFromKey(candidate.key) === normalized,
    );
    if (!matched) return null;

    // tenant-scope-ignore: exact active public global model id resolved above
    const model = await prisma.model.findFirst({
      include: {
        providerContracts: true,
        providerOffers: {
          include: {
            executionModel: { include: { providerContracts: true } },
          },
        },
      },
      where: {
        id: matched.id,
        isActive: true,
        isDeleted: false,
        isLegacy: false,
        isPublic: true,
        organizationId: null,
      },
    });
    if (!model) return null;

    const settings = await prisma.providerRoutingSetting.findMany({
      take: PROVIDER_ROUTING_SETTINGS_LIMIT,
    });
    const settingsByProvider = new Map(
      settings.map((setting) => [setting.provider, setting.isActive]),
    );
    const sources: OfferSourceSnapshot[] = model.providerOffers.length
      ? model.providerOffers
      : [
          {
            executionModel: model,
            id: 'native',
            isActive: true,
            priority: 0,
          },
        ];
    const sourceIds = [
      ...new Set([
        model.id,
        ...sources.map((offer) => offer.executionModel.id),
      ]),
    ];
    // tenant-scope-ignore: price observations belong to platform catalog model ids resolved above
    const rawObservations = prisma.modelPriceObservation?.findMany
      ? await prisma.modelPriceObservation.findMany({
          orderBy: { observedAt: 'desc' },
          take: PRICE_OBSERVATION_HISTORY_LIMIT,
          where: { modelId: { in: sourceIds } },
        })
      : [];
    const normalizedObservations = rawObservations.map(
      normalizePriceObservationRow,
    );
    const providers = buildPublicModelProviders(
      model.id,
      sources,
      settingsByProvider,
      normalizedObservations,
    );
    const priceHistory = buildModelPriceHistory(
      sources,
      normalizedObservations,
    );
    const sourceKeys = [
      ...new Set([
        model.key,
        ...sources.map((offer) => offer.executionModel.key),
        ...sources
          .map((offer) => offer.executionModel.endpoint)
          .filter((endpoint): endpoint is string => Boolean(endpoint)),
      ]),
    ];
    const sampleOutputs = await findPublicSampleOutputs(
      prisma,
      model.category,
      sourceKeys,
      model.key,
    );
    const liveCredits = resolveLiveModelCreditPricing(model);

    return {
      aspectRatios: model.aspectRatios,
      capabilities: model.capabilities,
      category: model.category,
      cost: liveCredits.cost,
      costPerUnit: liveCredits.costPerUnit,
      ...(model.costTier ? { costTier: model.costTier } : {}),
      ...(model.defaultAspectRatio
        ? { defaultAspectRatio: model.defaultAspectRatio }
        : {}),
      ...(model.defaultDuration !== null
        ? { defaultDuration: model.defaultDuration }
        : {}),
      ...(model.description ? { description: model.description } : {}),
      durations: model.durations,
      hasAudioToggle: Boolean(model.hasAudioToggle),
      hasEndFrame: Boolean(model.hasEndFrame),
      hasResolutionOptions: Boolean(model.hasResolutionOptions),
      id: model.id,
      isDefault: model.isDefault,
      isHighlighted: model.isHighlighted,
      key: model.key,
      label: model.label,
      marginMultiplier: getRuntimeMarginMultiplier(),
      ...(model.maxOutputs !== null ? { maxOutputs: model.maxOutputs } : {}),
      ...(model.maxReferences !== null
        ? { maxReferences: model.maxReferences }
        : {}),
      minCost: liveCredits.minCost,
      priceHistory,
      ...(model.pricingType ? { pricingType: model.pricingType } : {}),
      provider: model.provider,
      providers,
      ...(model.qualityTier ? { qualityTier: model.qualityTier } : {}),
      recommendedFor: model.recommendedFor,
      sampleOutputs,
      slug: modelSlugFromKey(model.key),
      ...(model.speedTier ? { speedTier: model.speedTier } : {}),
      supportsFeatures: model.supportsFeatures,
    };
  },
);
