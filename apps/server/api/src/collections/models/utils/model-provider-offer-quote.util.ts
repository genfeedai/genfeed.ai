import { projectModelBillablePricingProfile } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import { mapProviderOfferInput } from '@api/collections/models/utils/provider-offer-input.util';
import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import { normalizeModelProviderQuoteRequest } from '@api/helpers/utils/credits/model-provider-quote-request.util';
import type { ByokService } from '@api/services/byok/byok.service';
import { resolveModelByokProvider } from '@api/services/byok/byok-provider-map.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  HEYGEN_VIDEO_OFFER,
  isRetiredGenerationModel,
  isStandbyOffer,
  KLING_45_OFFER,
  LYRIA_PRO_OFFER,
  REVIEWED_MEDIA_OFFERS,
} from '@genfeedai/contracts/constants';
import type {
  ModelBillablePricingProfile,
  ModelBillableQuoteSnapshot,
  RoutedModelDispatch,
} from '@genfeedai/contracts/interfaces';
import {
  getRuntimeMarginMultiplier,
  quoteModelBillablePricing,
} from '@genfeedai/pricing';
import { platformOrTenantScope } from '@libs/prisma/platform-scope';
import { ServiceUnavailableException } from '@nestjs/common';

export type RoutedPricingProfile = ModelBillablePricingProfile & {
  routedDispatch?: RoutedModelDispatch;
  /** A verified vendor expense can change before the customer tariff does. */
  routedProviderCostUsd?: number;
  preparedProviderInput?: Record<string, unknown>;
};

export async function findModelProviderOfferQuote(
  prisma: PrismaService,
  key: string,
  organizationId: string | undefined,
  input: ModelCreditQuoteInput,
  byok?: Pick<ByokService, 'lookupApiKey'>,
): Promise<RoutedPricingProfile | undefined> {
  if (isRetiredGenerationModel(key)) throw new RetiredModelException(key);
  const lookup = (key: string) =>
    // tenant-scope-ignore: exact catalog key is restricted to this organization or platform rows.
    prisma.model.findFirst({
      where: {
        key,
        isDeleted: false,
        ...platformOrTenantScope(organizationId),
      },
      include: {
        providerOffers: {
          include: { executionModel: { include: { providerContracts: true } } },
        },
      },
    });
  const requested = await lookup(key);
  if (!requested) return undefined;
  const legacy =
    requested.isProviderVariant &&
    !requested.organizationId &&
    key === KLING_45_OFFER.executionModelKey;
  const model = legacy ? await lookup(KLING_45_OFFER.modelKey) : requested;
  if (
    !model ||
    (legacy &&
      (!requested.isActive ||
        requested.lifecycle === 'RETIRED' ||
        model.organizationId ||
        !model.providerOffers.some(
          (offer) => offer.executionModel.id === requested.id,
        )))
  )
    throw unavailable();
  if (!model.isActive || model.lifecycle === 'RETIRED') throw unavailable();
  const disabled = new Set(
    (
      await prisma.providerRoutingSetting.findMany({
        where: { isActive: false },
        select: { provider: true },
      })
    ).map((setting) => setting.provider),
  );
  if (!model.providerOffers.length) {
    if (
      disabled.has(model.provider) ||
      (model.pinnedProvider && model.provider !== model.pinnedProvider)
    )
      throw unavailable();
    return undefined;
  }
  const kling = model.key === KLING_45_OFFER.modelKey;
  // Check the saved selection's original credential before comparing platform
  // offers. A lookup failure must not silently switch a customer to credits.
  const heygen = model.key === HEYGEN_VIDEO_OFFER.modelKey;
  const credential =
    kling ||
    heygen ||
    REVIEWED_MEDIA_OFFERS.some((offer) => offer.modelKey === model.key)
      ? resolveModelByokProvider(key, requested.provider)
      : undefined;
  const ownProvider =
    credential &&
    organizationId &&
    byok &&
    (await byok.lookupApiKey(organizationId, credential))
      ? requested.provider
      : undefined;
  const candidates: {
    profile: RoutedPricingProfile;
    cost: number;
    isStandby: boolean;
    priority: number;
    id: string;
  }[] = [];
  let isMainOfferOpen = false;
  const hasOnlyStandbys = model.providerOffers.every(
    ({ executionModel }) =>
      executionModel.id === model.id ||
      isStandbyOffer(model.key, executionModel.key),
  );
  for (const offer of model.providerOffers) {
    const source = offer.executionModel;
    const isStandby = isStandbyOffer(model.key, source.key);
    if (
      ![
        ...(model.category === 'video' ? ['beatapi'] : []),
        ...(heygen && source.key === HEYGEN_VIDEO_OFFER.executionModelKey
          ? ['heygen']
          : []),
        'replicate',
        'fal',
        ...(model.category === 'video' || model.category === 'image'
          ? ['fliq']
          : []),
      ].includes(source.provider) ||
      (ownProvider && source.provider !== ownProvider) ||
      source.lifecycle === 'RETIRED' ||
      isRetiredGenerationModel(source.endpoint) ||
      !offer.isActive ||
      disabled.has(source.provider) ||
      !source.isActive ||
      source.isDeleted ||
      (source.organizationId && source.organizationId !== organizationId) ||
      source.category !== model.category ||
      ((input.outputs ?? 1) > 1 &&
        Boolean(source.isBatchSupported) !== Boolean(model.isBatchSupported)) ||
      (model.pinnedProvider && model.pinnedProvider !== source.provider)
    )
      continue;
    if (!isStandby) isMainOfferOpen = true;
    const profile = projectModelBillablePricingProfile(
      source,
      source.providerContracts,
    );
    if (!profile.reviewedPricing) {
      // Without reviewed rates a model is priced from its catalog cost. A
      // standby must not take that price away.
      if (source.id === model.id && hasOnlyStandbys) return undefined;
      continue;
    }
    if (
      source.id !== model.id &&
      profile.reviewedPricing.rates.some(
        (rate) =>
          rate.unit === 'video-token' || rate.unit === 'input-video-token',
      )
    )
      continue;
    const prepared =
      source.id === requested.id ||
      // Flat per-track estimates have no prompt yet. Dispatch validates
      // the composed prompt against the active registration before submit.
      (source.key === LYRIA_PRO_OFFER.executionModelKey && !input.providerInput)
        ? input.providerInput
        : mapProviderOfferInput(source.providerInputSchema, input, {
            endpoint: source.endpoint,
            provider: source.provider,
          });
    if (prepared === null) continue;
    const request = {
      ...input,
      provider: source.provider,
      providerInput: prepared,
    };
    const priced = quoteModelBillablePricing(
      { ...profile, key },
      normalizeModelProviderQuoteRequest({ ...profile, key }, key, request),
      getRuntimeMarginMultiplier(),
      new Date().toISOString(),
      prepared ? { kind: 'dispatch', input: prepared } : undefined,
    );
    if (priced.status !== 'priced' || priced.snapshot.providerCostUsd === null)
      continue;
    candidates.push({
      id: offer.id,
      priority: offer.priority,
      isStandby,
      cost: kling
        ? kling45VendorCost(priced.snapshot, priced.snapshot.providerCostUsd)
        : priced.snapshot.providerCostUsd,
      profile: {
        ...profile,
        key,
        preparedProviderInput: prepared,
        routedDispatch: {
          offerId: offer.id,
          executionModelKey: source.key,
          endpoint: source.endpoint,
          provider: source.provider,
          schemaFamily: source.providerSchemaFamily,
        },
      },
    });
  }
  candidates.sort(
    (left, right) =>
      Number(left.isStandby) - Number(right.isStandby) ||
      left.cost - right.cost ||
      left.priority - right.priority ||
      left.id.localeCompare(right.id),
  );
  const selected = candidates[0];
  // A standby price must not replace a main offer that is on but has no price
  // for this request: the customer would silently pay the other provider's rate.
  if (!selected || (selected.isStandby && isMainOfferOpen)) throw unavailable();
  const fallback = candidates.find(
    (candidate) => candidate.profile.provider !== selected.profile.provider,
  );
  if (
    !selected.profile.reviewedPricing?.rates.some(
      (rate) =>
        rate.unit === 'video-token' || rate.unit === 'input-video-token',
    ) &&
    selected.profile.routedDispatch &&
    fallback?.profile.routedDispatch
  ) {
    selected.profile.routedDispatch.fallback = {
      ...fallback.profile.routedDispatch,
      rateVersion: fallback.profile.rateVersion,
      providerCostUsd: fallback.cost,
    };
  }
  if (kling) selected.profile.routedProviderCostUsd = selected.cost;
  return selected.profile;
}
function unavailable() {
  return new ServiceUnavailableException({
    code: 'PRICING_UNAVAILABLE',
    message:
      'No active provider offer has reviewed pricing and a compatible input contract',
  });
}

// fal's published costs changed before the customer tariff was updated.
// https://fal.ai/models/kling/v4.5-preview/image-to-video (and text-to-video), 2026-12-25.
// Only correct the old unit amounts for offer comparison and vendor expense.
function kling45VendorCost(
  quote: ModelBillableQuoteSnapshot,
  cost: number,
): number {
  if (quote.provider !== 'fal') return cost;
  const { duration, outputs, selectors } = quote.quantities;
  const seconds = (duration ?? 0) * (outputs ?? 1);
  const rates = quote.pricingProfile.reviewedPricing?.rates;
  if (!seconds || rates?.length !== 1 || rates[0].unit !== 'second')
    return cost;
  if (selectors?.resolution === '480p' && rates[0].unitPriceUsd === 0.049)
    return (seconds * 66) / 1000;
  if (selectors?.resolution === '1080p' && rates[0].unitPriceUsd === 0.197)
    return (seconds * 246) / 1000;
  return cost;
}
