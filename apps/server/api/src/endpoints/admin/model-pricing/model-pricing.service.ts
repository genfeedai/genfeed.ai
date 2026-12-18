import {
  parseContractReviewedPricing,
  projectModelBillablePricingProfile,
} from '@api/collections/models/utils/model-billable-pricing-profile.util';
import { classifyModelRowPricingAttention } from '@api/collections/models/utils/model-pricing-attention.util';
import {
  findPendingOpenRouterTokenRate,
  type OpenRouterTokenRates,
} from '@api/collections/models/utils/openrouter-token-rate.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { seedReviewedProviderRates } from '@api/seeds/reviewed-provider-rates-seed';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ModelLifecycle } from '@genfeedai/contracts';
import type {
  AdminModelPricingReport,
  AdminModelPricingRow,
  AdminModelUsageReport,
  ModelPricingEvidence,
  ModelPricingFixResult,
} from '@genfeedai/contracts/interfaces';
import { PROVIDER_PRICE_SYNC_TASKS } from '@genfeedai/contracts/queue';
import {
  describeProviderRateChanges,
  enumerateReviewedVariantSelectors,
  hashReviewedProviderRates,
  hasPendingProviderRateDrift,
  isUnapprovedDraft,
  needsModelPricingFix,
  quoteModelBillablePricing,
  REVIEWED_RATE_SHEET_ENTRIES,
  type ReviewedRateSheetEntry,
  resolveAgentChatMarginMultiplier,
  selectorNumber,
  UNPRICED_MODELS,
} from '@genfeedai/pricing';
import {
  type Model,
  type ModelProviderContract,
  Prisma,
} from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { platformOrTenantScope } from '@libs/prisma/platform-scope';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';

const HYPHENS_OR_SPACES_PATTERN = /[- ]/g;

const pricingContractSelect = {
  provider: true,
  endpoint: true,
  discoveredAt: true,
  version: true,
  reviewStatus: true,
  currency: true,
  billingUnit: true,
  unitPrice: true,
  conditionalDimensions: true,
  mappingStatus: true,
  lastSeenAt: true,
  pricing: true,
} satisfies Prisma.ModelProviderContractSelect;
const pricingModelSelect = {
  endpoint: true,
  isDeleted: true,
  id: true,
  key: true,
  provider: true,
  category: true,
  isActive: true,
  isFree: true,
  lifecycle: true,
  pricingType: true,
  cost: true,
  costPerUnit: true,
  minCost: true,
  providerCostUsd: true,
  inputCostPerMillionTokens: true,
  outputCostPerMillionTokens: true,
  defaultDuration: true,
  durations: true,
  minDimensions: true,
  maxDimensions: true,
  maxOutputs: true,
  maxReferences: true,
  isBatchSupported: true,
  hasAudioToggle: true,
  hasResolutionOptions: true,
  reviewedProviderContractVersion: true,
  pendingProviderContractVersion: true,
  reviewStatus: true,
  providerInputSchema: true,
  providerSyncStatus: true,
  providerSyncFailureCode: true,
  providerPricingSyncedAt: true,
  operatorOverriddenFields: true,
  providerContracts: { select: pricingContractSelect },
} satisfies Prisma.ModelSelect;
type PricingModel = Pick<
  Model,
  | 'endpoint'
  | 'isDeleted'
  | 'id'
  | 'key'
  | 'provider'
  | 'category'
  | 'isActive'
  | 'isFree'
  | 'lifecycle'
  | 'pricingType'
  | 'cost'
  | 'costPerUnit'
  | 'minCost'
  | 'providerCostUsd'
  | 'inputCostPerMillionTokens'
  | 'outputCostPerMillionTokens'
  | 'defaultDuration'
  | 'durations'
  | 'minDimensions'
  | 'maxDimensions'
  | 'maxOutputs'
  | 'maxReferences'
  | 'isBatchSupported'
  | 'hasAudioToggle'
  | 'hasResolutionOptions'
  | 'reviewedProviderContractVersion'
  | 'pendingProviderContractVersion'
  | 'reviewStatus'
  | 'providerInputSchema'
  | 'providerSyncStatus'
  | 'providerSyncFailureCode'
  | 'providerPricingSyncedAt'
  | 'operatorOverriddenFields'
>;
type PricingContract = Pick<
  ModelProviderContract,
  | 'provider'
  | 'endpoint'
  | 'discoveredAt'
  | 'version'
  | 'reviewStatus'
  | 'currency'
  | 'billingUnit'
  | 'unitPrice'
  | 'conditionalDimensions'
  | 'mappingStatus'
  | 'lastSeenAt'
  | 'pricing'
>;

const RATES_CHANGED =
  'Provider rates changed since they were loaded; reload and review again';
const UNPRICEABLE_AFTER_APPROVAL =
  'Approving these rates would leave the model unpriceable';
const NO_PROVIDER_RATE_ACTION =
  'No pending provider rates differ from the approved ones';

function evidence(
  contract: PricingContract | undefined,
): ModelPricingEvidence | null {
  if (!contract) return null;
  const pricing = Array.isArray(contract.pricing)
    ? readRecord(contract.pricing[0])
    : readRecord(contract.pricing);
  return {
    source: typeof pricing.source === 'string' ? pricing.source : null,
    sourceUrl: typeof pricing.sourceUrl === 'string' ? pricing.sourceUrl : null,
    verifiedAt:
      typeof pricing.verifiedAt === 'string' ? pricing.verifiedAt : null,
    rates: null,
    version: contract.version,
    reviewStatus: contract.reviewStatus,
    currency: contract.currency,
    billingUnit: contract.billingUnit,
    unitPrice: contract.unitPrice,
    conditionalDimensions: readRecord(contract.conditionalDimensions),
    mappingStatus: contract.mappingStatus,
    observedAt: contract.lastSeenAt.toISOString(),
  };
}

/**
 * Approving a pending OpenRouter list price writes the row's token columns and
 * pins them, so the deploy-time catalog sync cannot put the old price back. The
 * reviewed contract stays: it carries terms this price says nothing about.
 */
function openRouterTokenRateApproval(
  overridden: readonly string[] | null,
  rates: OpenRouterTokenRates,
) {
  const columns = {
    ...(rates.inputUsdPerMillion === null
      ? {}
      : { inputCostPerMillionTokens: rates.inputUsdPerMillion }),
    ...(rates.outputUsdPerMillion === null
      ? {}
      : { outputCostPerMillionTokens: rates.outputUsdPerMillion }),
  };
  return {
    ...columns,
    operatorOverriddenFields: [
      ...new Set([...(overridden ?? []), ...Object.keys(columns)]),
    ],
  };
}

function priceTypeForUnit(unit: string | null): string | null {
  switch (unit?.toLowerCase().replaceAll(HYPHENS_OR_SPACES_PATTERN, '_')) {
    case 'image':
      return 'flat';
    case 'request':
      return 'per-request';
    case 'second':
    case 'video_second':
    case 'second_of_video':
      return 'per-second';
    case 'megapixel':
      return 'per-megapixel';
    default:
      return null;
  }
}

export function projectAdminModelPricing(
  model: PricingModel,
  contracts: PricingContract[],
  margin: number | null,
  retrievedAt: string,
): AdminModelPricingRow {
  const reviewed = evidence(
    contracts.find((c) => c.version === model.reviewedProviderContractVersion),
  );
  const pending = evidence(
    contracts.find((c) => c.version === model.pendingProviderContractVersion),
  );
  // An inactive model still needs a price before an operator can switch it
  // on, so it is quoted and classified like an active one. A retired row never
  // bills (dispatch stops on it), and an inactive row the rate
  // sheet deliberately leaves unpriced has its reason recorded already. A draft
  // that never had an approved rate is not an alert either (it is never offered
  // to customers), and neither is a row a reviewer rejected: that decision is
  // recorded and the row is never switched on without a new review.
  const isRetired = String(model.lifecycle) === ModelLifecycle.RETIRED;
  const pricingModel = {
    ...model,
    isActive:
      !isRetired &&
      (model.isActive ||
        (!Object.hasOwn(UNPRICED_MODELS, model.key) &&
          model.reviewStatus !== 'rejected' &&
          !isUnapprovedDraft(model))),
  };
  const profile = projectModelBillablePricingProfile(pricingModel, contracts);
  if (reviewed && profile.reviewedPricing) {
    if (model.provider === 'fal') reviewed.source = 'fal-pricing-api';
    reviewed.rates = profile.reviewedPricing.rates;
    reviewed.sourceUrl = profile.reviewedPricing.sourceUrl;
    reviewed.verifiedAt = profile.reviewedPricing.verifiedAt;
  }
  const reasons: string[] = [];
  // Rate-based evidence (a rate sheet, a Replicate billing page, a Fal price)
  // prices every declared variant itself; the scalar configured-row checks
  // below only describe legacy single-rate evidence.
  const hasReviewedRates = profile.reviewedPricing !== null;
  // A live text model with both token rates settles on actual token usage, so
  // those rates are its price and no single-rate evidence applies to it.
  const isTokenPricedText =
    model.category === 'text' &&
    model.isActive &&
    !isRetired &&
    (model.inputCostPerMillionTokens ?? 0) > 0 &&
    (model.outputCostPerMillionTokens ?? 0) > 0;
  const hasScalarPricing = !hasReviewedRates && !isTokenPricedText;
  const hasPolicy =
    typeof margin === 'number' && Number.isFinite(margin) && margin > 0;
  const rate = model.providerCostUsd;
  const hasRate =
    typeof rate === 'number' &&
    Number.isFinite(rate) &&
    (rate > 0 || (rate === 0 && model.isFree));
  if (!hasPolicy) reasons.push('Configured conversion policy unavailable');
  if (!hasRate && hasScalarPricing)
    reasons.push(
      'Configured provider USD unavailable; stored credits do not verify provider cost',
    );
  if (!isTokenPricedText && reviewed?.reviewStatus !== 'approved')
    reasons.push('No approved provider pricing evidence');
  if (
    reviewed &&
    hasScalarPricing &&
    Object.keys(reviewed.conditionalDimensions).length > 0
  )
    reasons.push('Conditional provider rates require variant reconciliation');
  if (
    reviewed &&
    hasScalarPricing &&
    (reviewed.currency !== 'USD' || !priceTypeForUnit(reviewed.billingUnit))
  )
    reasons.push('Provider currency or billed unit unsupported');
  if (reviewed && hasScalarPricing) {
    const price =
      reviewed.unitPrice === null || reviewed.unitPrice.trim() === ''
        ? NaN
        : Number(reviewed.unitPrice);
    if (!Number.isFinite(price) || price < 0 || (price === 0 && !model.isFree))
      reasons.push('Reviewed provider rate is missing or invalid');
    if (reviewed.mappingStatus !== 'supported')
      reasons.push('Provider pricing mapping is not supported');
    const verifiedAt = Date.parse(reviewed.verifiedAt ?? '');
    const age = Date.parse(retrievedAt) - verifiedAt;
    // Rates are refreshed, never expired: only a missing or future date fails.
    if (
      !reviewed.sourceUrl?.startsWith('https://') ||
      reviewed.source === 'curated-known-cost' ||
      reviewed.source === 'reviewed-registry' ||
      !Number.isFinite(verifiedAt) ||
      age < 0
    )
      reasons.push(
        'Official provider rate source/verification date unavailable; observation is not verification',
      );
  }
  const pendingContract = contracts.find(
    (c) => c.version === model.pendingProviderContractVersion,
  );
  const pendingPricing = parseContractReviewedPricing(model, pendingContract);
  if (pending && pendingPricing) pending.rates = pendingPricing.rates;
  const hasRateDrift = hasPendingProviderRateDrift(
    profile.reviewedPricing
      ? hashReviewedProviderRates(profile.reviewedPricing.rates)
      : null,
    pendingPricing ? hashReviewedProviderRates(pendingPricing.rates) : null,
  );
  // A never-reviewed model whose refresh parsed the provider's rates: red until
  // an operator approves them.
  const hasUnreviewedRates =
    !profile.reviewedPricing &&
    pendingPricing !== null &&
    pendingContract?.mappingStatus === 'supported';
  const pendingTokenRate = findPendingOpenRouterTokenRate(model, contracts);
  const pendingRateChanges =
    pendingTokenRate?.changes ??
    ((hasRateDrift || hasUnreviewedRates) && pendingPricing
      ? describeProviderRateChanges(
          profile.reviewedPricing?.rates ?? [],
          pendingPricing.rates,
        )
      : []);
  if (hasRateDrift || pendingTokenRate)
    reasons.push(
      'The provider changed its price; the approved rate keeps charging until approved',
    );
  if (hasUnreviewedRates)
    reasons.push('Provider rates were read and are ready to approve');
  else if (
    !profile.reviewedPricing &&
    model.providerSyncFailureCode?.startsWith('rates_unavailable:')
  )
    reasons.push(
      `Provider rates could not be read (${model.providerSyncFailureCode})`,
    );
  if (model.category === 'text' && !isTokenPricedText)
    reasons.push(
      'Text uses actual answering-model token/usage settlement; catalog sample is not a token quote',
    );
  const identity = { modelKey: model.key, provider: model.provider };
  // A variant model is quoted at its first declared variant; the attention
  // classification below proves every variant prices.
  const firstVariant = profile.reviewedPricing
    ? enumerateReviewedVariantSelectors(profile.reviewedPricing.rates)[0]
    : undefined;
  const variantSelectors =
    firstVariant && Object.keys(firstVariant).length
      ? { selectors: firstVariant }
      : {};
  const unitQuote = quoteModelBillablePricing(
    profile,
    {
      ...identity,
      ...variantSelectors,
      duration: selectorNumber(firstVariant?.duration) ?? 1,
      width: 1000,
      height: 1000,
    },
    margin,
    retrievedAt,
    { kind: 'frozen' },
  );
  const sampleQuote = quoteModelBillablePricing(
    profile,
    {
      ...identity,
      ...variantSelectors,
      ...(selectorNumber(firstVariant?.duration) !== null
        ? { duration: selectorNumber(firstVariant?.duration) as number }
        : model.defaultDuration !== null
          ? { duration: model.defaultDuration }
          : {}),
    },
    margin,
    retrievedAt,
    { kind: 'frozen' },
  );
  if (unitQuote.status === 'unresolved' && hasScalarPricing)
    reasons.push(unitQuote.reason);
  const attention = classifyModelRowPricingAttention(
    pricingModel,
    contracts,
    margin,
    new Date(retrievedAt),
    profile,
  );
  if (hasReviewedRates)
    for (const item of attention)
      if (!reasons.includes(item.reason)) reasons.push(item.reason);
  const hasMismatch =
    !!reviewed &&
    hasScalarPricing &&
    reviewed.unitPrice !== null &&
    reviewed.unitPrice.trim() !== '' &&
    Number.isFinite(Number(reviewed.unitPrice)) &&
    priceTypeForUnit(reviewed.billingUnit) !== null &&
    hasRate &&
    (Number(reviewed.unitPrice) !== rate ||
      priceTypeForUnit(reviewed.billingUnit) !== (model.pricingType || 'flat'));
  if (hasMismatch)
    reasons.push('Approved provider rate/unit differs from configured row');
  if (model.cost === 0 && !model.isFree && !hasRate && hasScalarPricing)
    reasons.push(
      'Zero stored credits are unresolved, not an explicit free model',
    );
  const schema = readRecord(model.providerInputSchema);
  const properties = readRecord(schema.properties);
  const selectors = Object.fromEntries(
    [
      'resolution',
      'quality',
      'mode',
      'generate_audio',
      'fps',
      'num_frames',
      'num_outputs',
    ].flatMap((key) => {
      const property = readRecord(properties[key]);
      return Object.keys(property).length
        ? [
            [
              key,
              {
                enum: property.enum ?? null,
                default: property.default ?? null,
                minimum: property.minimum ?? null,
                maximum: property.maximum ?? null,
              },
            ],
          ]
        : [];
    }),
  );
  return {
    id: model.id,
    key: model.key,
    provider: model.provider,
    category: model.category,
    isActive: model.isActive,
    isFree: model.isFree,
    lifecycle: model.lifecycle,
    pricingType: model.pricingType,
    configuredCost: model.cost,
    configuredCostPerUnit: model.costPerUnit,
    configuredMinCost: model.minCost,
    configuredProviderCostUsd: model.providerCostUsd,
    inputCostPerMillionTokens: model.inputCostPerMillionTokens,
    outputCostPerMillionTokens: model.outputCostPerMillionTokens,
    effectiveUnitCredits:
      unitQuote.status === 'priced' ? unitQuote.snapshot.credits : null,
    marginMultiplier: margin,
    effectiveSampleCredits:
      sampleQuote.status === 'priced' ? sampleQuote.snapshot.credits : null,
    sampleDuration: model.defaultDuration,
    dimensions: {
      selectors,
      durations: model.durations,
      minDimensions: model.minDimensions,
      maxDimensions: model.maxDimensions,
      maxOutputs: model.maxOutputs,
      maxReferences: model.maxReferences,
      isBatchSupported: model.isBatchSupported,
      hasAudioToggle: model.hasAudioToggle,
      hasResolutionOptions: model.hasResolutionOptions,
    },
    reviewed,
    pending,
    status: hasMismatch
      ? 'discrepant'
      : reasons.length
        ? 'unresolved'
        : 'verified',
    reasons,
    attentionLevel: attention[0]?.level ?? null,
    attention,
    pendingRateChanges,
    // A retired model never bills (dispatch stops on it), so a rate waiting on
    // it is nothing to approve and "Fix all pricing" must not touch it.
    isRateApprovalAvailable:
      !isRetired &&
      (hasRateDrift || hasUnreviewedRates || pendingTokenRate !== null) &&
      pendingContract?.mappingStatus === 'supported',
    providerSyncStatus: model.providerSyncStatus,
    providerSyncFailureCode: model.providerSyncFailureCode,
    providerPricingSyncedAt:
      model.providerPricingSyncedAt?.toISOString() ?? null,
  };
}

function isSyncProvider(provider: string): boolean {
  return Object.hasOwn(PROVIDER_PRICE_SYNC_TASKS, provider);
}

const marginSelect = {
  marginMultiplierGeneration: true,
  marginMultiplierAgentChat: true,
} as const;

function configuredMargin(
  setting: {
    marginMultiplierGeneration: number | null;
    marginMultiplierAgentChat: number | null;
  } | null,
  model?: Pick<PricingModel, 'category' | 'provider'>,
): number | null {
  if (model?.category === 'text' && model.provider === 'openrouter')
    return resolveAgentChatMarginMultiplier(setting?.marginMultiplierAgentChat);
  const value = setting?.marginMultiplierGeneration;
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : null;
}

@Traced()
@Injectable()
export class AdminModelPricingService {
  constructor(private readonly prisma: PrismaService) {}

  async getReport(source: string): Promise<AdminModelPricingReport> {
    return this.prisma.$transaction(
      async (transaction) => {
        const retrievedAt = new Date().toISOString();
        const [models, setting] = await Promise.all([
          // Superadmin report over the platform-global model registry.
          crossOrgUnsafe(
            async () =>
              await transaction.model.findMany({
                where: { organizationId: null, isDeleted: false },
                orderBy: { key: 'asc' },
                select: pricingModelSelect,
              }),
          ),
          transaction.platformSetting.findFirst({
            where: { key: 'platform', isDeleted: false },
            select: marginSelect,
          }),
        ]);
        const margin = configuredMargin(setting);
        return {
          id: 'model-pricing',
          retrievedAt,
          source,
          isConversionPolicyConfigured: margin !== null,
          marginMultiplierGeneration: margin,
          rows: models.map((model) =>
            projectAdminModelPricing(
              model,
              model.providerContracts,
              configuredMargin(setting, model),
              retrievedAt,
            ),
          ),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /**
   * Runs and vendor cost per platform model over the last `periodDays` days,
   * across every organization (superadmin only). A model counts its own runs
   * and the runs of every provider registration routed for it, so a model
   * served by another provider still shows its usage. BYOK runs cost the
   * platform nothing and are left out, like the model detail usage.
   */
  async getUsage(periodDays: number): Promise<AdminModelUsageReport> {
    const since = new Date();
    since.setUTCHours(0, 0, 0, 0);
    since.setUTCDate(since.getUTCDate() - periodDays + 1);
    const [models, ledger] = await Promise.all([
      // Platform registry rows, proven to the CLOUD tenant guard by the
      // platform-or-tenant arm (no cross-organization hatch).
      // sql-risk-audit: ignore unbounded-read -- The platform model registry is a small curated catalogue read whole by the admin models table itself.
      // tenant-scope-ignore: superadmin usage report over the platform-global model registry; the where spreads platformOrTenantScope() (organizationId null or the caller's own) with isDeleted:false
      this.prisma.model.findMany({
        where: { isDeleted: false, ...platformOrTenantScope() },
        orderBy: { key: 'asc' },
        select: {
          id: true,
          key: true,
          providerOffers: {
            select: { executionModel: { select: { key: true } } },
          },
        },
      }),
      // Cross-organization aggregates are intentionally restricted to the superadmin endpoint.
      // sql-risk-audit: ignore raw-sql-review -- One grouped scan bounded by the createdAt window (media_vendor_costs_deleted_created_at_idx); the result has one row per model.
      this.prisma.$queryRaw<
        Array<{ model: string; generations: number; vendorCostUsd: number }>
      >(Prisma.sql`
        SELECT model, count(*)::int AS generations,
          coalesce(sum("vendorCostMicros"), 0)::float8 / 1000000 AS "vendorCostUsd"
        FROM media_vendor_costs
        WHERE "isDeleted" = false AND "isByok" = false
          AND "createdAt" >= ${since}
          AND ("workflowExecutionId" IS NULL OR "costEvidence" IN ('observed', 'calculated', 'byok'))
        GROUP BY model
      `),
    ]);
    const usageByKey = new Map(ledger.map((entry) => [entry.model, entry]));
    return {
      periodDays,
      rows: models.map((model) => {
        const keys = new Set([
          model.key,
          ...model.providerOffers.map((offer) => offer.executionModel.key),
        ]);
        let generations = 0;
        let vendorCostUsd = 0;
        for (const key of keys) {
          generations += usageByKey.get(key)?.generations ?? 0;
          vendorCostUsd += usageByKey.get(key)?.vendorCostUsd ?? 0;
        }
        return { generations, id: model.id, key: model.key, vendorCostUsd };
      }),
    };
  }

  /**
   * Promote the pending provider rates to the reviewed contract (#6196). The
   * new rate takes effect from the next quote; approver and time are recorded
   * on the contract and the model. Registry fields (activation, schema, row
   * price) are untouched, except that an OpenRouter list price is the row's
   * token columns (see `openRouterTokenRateApproval`).
   */
  async approveRates(
    modelId: string,
    approvedBy: string,
    expectedPendingVersion: string,
  ): Promise<AdminModelPricingRow> {
    return this.prisma.$transaction(async (transaction) => {
      const retrievedAt = new Date();
      const [model, setting] = await Promise.all([
        // Platform registry row, proven to the CLOUD tenant guard by the
        // platform-or-tenant arm (no cross-organization hatch).
        // tenant-scope-ignore: superadmin approval over the platform-global model registry; the where spreads platformOrTenantScope() (organizationId null or the caller's own) with isDeleted:false and an exact id, so no other organization's row can match
        transaction.model.findFirst({
          where: { id: modelId, isDeleted: false, ...platformOrTenantScope() },
          select: pricingModelSelect,
        }),
        transaction.platformSetting.findFirst({
          where: { key: 'platform', isDeleted: false },
          select: marginSelect,
        }),
      ]);
      if (!model) throw new NotFoundException('Model', modelId);
      // The operator approves the exact rates they saw, never a newer refresh.
      if (model.pendingProviderContractVersion !== expectedPendingVersion)
        throw new ConflictException(RATES_CHANGED);
      const margin = configuredMargin(setting, model);
      const before = projectAdminModelPricing(
        model,
        model.providerContracts,
        margin,
        retrievedAt.toISOString(),
      );
      const pendingContract = model.providerContracts.find(
        (contract) => contract.version === model.pendingProviderContractVersion,
      );
      if (
        !before.isRateApprovalAvailable ||
        !pendingContract ||
        !model.pendingProviderContractVersion
      )
        throw new BadRequestException(NO_PROVIDER_RATE_ACTION);
      const tokenRate = findPendingOpenRouterTokenRate(
        model,
        model.providerContracts,
      );
      const promotion = tokenRate
        ? openRouterTokenRateApproval(
            model.operatorOverriddenFields,
            tokenRate.rates,
          )
        : {
            reviewedProviderContractVersion: pendingContract.version,
            reviewStatus: 'approved',
          };
      // Approving must never un-price a model: fal states one base price, so a
      // pending snapshot of it cannot price the dimensions a reviewed rate
      // sheet covers.
      const approved = projectAdminModelPricing(
        { ...model, ...promotion },
        model.providerContracts.map((contract) =>
          contract.version === pendingContract.version
            ? { ...contract, reviewStatus: 'approved' }
            : contract,
        ),
        margin,
        retrievedAt.toISOString(),
      );
      if (approved.attentionLevel === 'red')
        throw new BadRequestException(
          `${UNPRICEABLE_AFTER_APPROVAL}: ${approved.attention[0]?.reason ?? 'unpriceable'}`,
        );
      // Compare-and-set: promote only while the pending contract is still the
      // one the operator approved, so a refresh landing in between cannot be
      // approved unseen.
      // tenant-scope-ignore: superadmin approval over the platform-global model registry; the where spreads platformOrTenantScope() (organizationId null or the caller's own) with isDeleted:false and an exact id, so no other organization's row can match
      const promoted = await transaction.model.updateMany({
        data: {
          ...promotion,
          pendingProviderContractVersion: null,
          ...(tokenRate && model.providerSyncStatus === 'delisted'
            ? {}
            : {
                providerSyncFailedAt: null,
                providerSyncFailureCode: null,
                providerSyncStatus: 'fresh',
              }),
          reviewedAt: retrievedAt,
          reviewedBy: approvedBy,
        },
        where: {
          id: modelId,
          isDeleted: false,
          ...platformOrTenantScope(),
          pendingProviderContractVersion: expectedPendingVersion,
          ...(tokenRate
            ? {
                operatorOverriddenFields: {
                  equals: model.operatorOverriddenFields,
                },
                providerSyncStatus: model.providerSyncStatus,
              }
            : {}),
        },
      });
      if (promoted.count !== 1) throw new ConflictException(RATES_CHANGED);
      await transaction.modelProviderContract.update({
        data: {
          reviewStatus: 'approved',
          reviewedAt: retrievedAt,
          reviewedBy: approvedBy,
        },
        where: {
          provider_endpoint_version: {
            endpoint: pendingContract.endpoint,
            provider: pendingContract.provider,
            version: pendingContract.version,
          },
        },
      });
      // tenant-scope-ignore: superadmin approval over the platform-global model registry; the where spreads platformOrTenantScope() (organizationId null or the caller's own) with isDeleted:false and an exact id, so no other organization's row can match
      const refreshed = await transaction.model.findFirst({
        where: { id: modelId, isDeleted: false, ...platformOrTenantScope() },
        select: pricingModelSelect,
      });
      if (!refreshed) throw new NotFoundException('Model', modelId);
      return projectAdminModelPricing(
        refreshed,
        refreshed.providerContracts,
        margin,
        retrievedAt.toISOString(),
      );
    });
  }

  /**
   * Reprice models whose provider pricing is missing or changed. Pending
   * provider rates are approved now, which is the operator's explicit approval
   * (the caller is a superadmin pressing "Fix pricing"). A model that cannot
   * be priced and has a reviewed rate sheet entry gets that sheet re-applied
   * against its current provider schema, which also repairs a sheet whose
   * dimensions went stale. Models with no rates loaded yet are reported so the
   * controller can queue the provider price import; the rest need a hand-set
   * price. Pass `modelIds` to fix specific rows, omit it to fix every row that
   * needs it.
   */
  async fixPricing(
    approvedBy: string,
    modelIds?: readonly string[],
  ): Promise<ModelPricingFixResult> {
    const report = await this.getReport('model-pricing-fix');
    const wanted = modelIds?.length ? new Set(modelIds) : null;
    const rows = report.rows.filter(
      (row) =>
        (wanted === null || wanted.has(row.id)) && needsModelPricingFix(row),
    );
    const result: ModelPricingFixResult = {
      approved: [],
      changed: [],
      repaired: [],
      syncQueued: [],
      unresolved: [],
    };
    const sheetEntries = await this.findRateSheetEntries(
      rows.filter((row) => row.attentionLevel === 'red'),
    );
    for (const row of rows) {
      const entry = { id: row.id, key: row.key };
      const entries = sheetEntries.get(row.id);
      if (
        entries?.length &&
        (await seedReviewedProviderRates(this.prisma, entries, undefined, {
          reviewedBy: approvedBy,
        })) > 0
      ) {
        result.repaired.push(entry);
        continue;
      }
      const pendingVersion = row.pending?.version;
      if (row.isRateApprovalAvailable && pendingVersion) {
        try {
          await this.approveRates(row.id, approvedBy, pendingVersion);
          result.approved.push(entry);
        } catch (error) {
          if (error instanceof BadRequestException) {
            result.unresolved.push({ ...entry, reason: error.message });
          } else if (error instanceof ConflictException) {
            result.changed.push(entry);
          } else {
            throw error;
          }
        }
      } else if (isSyncProvider(row.provider)) {
        result.syncQueued.push({ ...entry, provider: row.provider });
      } else {
        result.unresolved.push({
          ...entry,
          reason:
            row.attention[0]?.reason ??
            row.reasons[0] ??
            'No provider rates to approve',
        });
      }
    }
    await this.demoteStillUnpriced(result);
    return result;
  }

  /** The reviewed rate sheet entries that price each of the given models. */
  private async findRateSheetEntries(
    rows: readonly AdminModelPricingRow[],
  ): Promise<Map<string, ReviewedRateSheetEntry[]>> {
    const entries = new Map<string, ReviewedRateSheetEntry[]>();
    if (rows.length === 0) return entries;
    // tenant-scope-ignore: superadmin pricing repair over the platform-global model registry; the where spreads platformOrTenantScope() (organizationId null or the caller's own) with isDeleted:false and exact ids
    const models = await this.prisma.model.findMany({
      select: { endpoint: true, id: true, key: true, provider: true },
      where: {
        id: { in: rows.map((row) => row.id) },
        isDeleted: false,
        ...platformOrTenantScope(),
      },
    });
    for (const model of models) {
      const matching = REVIEWED_RATE_SHEET_ENTRIES.filter(
        (entry) =>
          entry.provider === model.provider &&
          (entry.endpoint === model.endpoint || entry.endpoint === model.key),
      );
      if (matching.length) entries.set(model.id, matching);
    }
    return entries;
  }

  /**
   * A re-applied sheet that still leaves a model unpriced did not fix it, so
   * say so instead of reporting a repair.
   */
  private async demoteStillUnpriced(
    result: ModelPricingFixResult,
  ): Promise<void> {
    if (result.repaired.length === 0) return;
    const after = await this.getReport('model-pricing-fix');
    const rowById = new Map(after.rows.map((row) => [row.id, row]));
    result.repaired = result.repaired.filter((entry) => {
      const row = rowById.get(entry.id);
      if (row?.attentionLevel !== 'red') return true;
      result.unresolved.push({
        ...entry,
        reason: row.attention[0]?.reason ?? 'Still cannot be priced',
      });
      return false;
    });
  }
}
