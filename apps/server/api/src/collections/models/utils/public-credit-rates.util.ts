import { projectModelBillablePricingProfile } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import { loadCurrentPricingContracts } from '@api/collections/models/utils/model-pricing-contracts.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  isRetiredGenerationModel,
  isStandbyOffer,
} from '@genfeedai/contracts/constants';
import type { PublicModelCreditRate } from '@genfeedai/contracts/interfaces';
import {
  getRuntimeMarginMultiplier,
  listPublicCreditRates,
} from '@genfeedai/pricing';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

const PRICED_MODEL_SELECT = {
  category: true,
  cost: true,
  costPerUnit: true,
  endpoint: true,
  hasAudioToggle: true,
  hasResolutionOptions: true,
  id: true,
  isActive: true,
  isDeleted: true,
  isFree: true,
  key: true,
  lifecycle: true,
  minCost: true,
  organizationId: true,
  pendingProviderContractVersion: true,
  pinnedProvider: true,
  pricingType: true,
  provider: true,
  providerCostUsd: true,
  providerInputSchema: true,
  reviewedProviderContractVersion: true,
} satisfies Prisma.ModelSelect;

/**
 * Customer credit prices of platform models, by model id, from the approved
 * contracts and the margin in force. The offers considered are the ones
 * admission would consider for a customer without own keys; a standby offer
 * never sets the price.
 */
export const findPublicModelCreditRates = traced(
  'findPublicModelCreditRates',
  async (
    prisma: PrismaService,
    modelIds: readonly string[],
  ): Promise<Map<string, PublicModelCreditRate[]>> => {
    if (!modelIds.length) return new Map();
    // tenant-scope-ignore: exact platform rows (organizationId:null) the public catalog already selected
    const models = await prisma.model.findMany({
      select: {
        ...PRICED_MODEL_SELECT,
        providerOffers: {
          orderBy: [{ priority: 'asc' }, { id: 'asc' }],
          select: {
            executionModel: { select: PRICED_MODEL_SELECT },
            isActive: true,
          },
        },
      },
      take: modelIds.length,
      where: {
        id: { in: [...modelIds] },
        isDeleted: false,
        organizationId: null,
      },
    });
    const providers = [
      ...new Set(
        models.flatMap((model) => [
          model.provider,
          ...model.providerOffers.map((offer) => offer.executionModel.provider),
        ]),
      ),
    ];
    const settings = await prisma.providerRoutingSetting.findMany({
      select: { provider: true },
      take: providers.length,
      where: { isActive: false, provider: { in: providers } },
    });
    const disabled = new Set(settings.map(({ provider }) => provider));
    const sourcesByModel = new Map(
      models.map((model) => [
        model.id,
        (model.providerOffers.length
          ? model.providerOffers
              .filter(
                (offer) =>
                  offer.isActive &&
                  !isStandbyOffer(model.key, offer.executionModel.key),
              )
              .map((offer) => offer.executionModel)
          : [model]
        ).filter(
          (source) =>
            source.isActive &&
            !source.isDeleted &&
            source.lifecycle !== 'RETIRED' &&
            source.organizationId === null &&
            source.category === model.category &&
            !disabled.has(source.provider) &&
            !isRetiredGenerationModel(source.endpoint) &&
            (!model.pinnedProvider || model.pinnedProvider === source.provider),
        ),
      ]),
    );
    const contracts = await loadCurrentPricingContracts(prisma, [
      ...new Map(
        [...sourcesByModel.values()]
          .flat()
          .map((source) => [source.id, source]),
      ).values(),
    ]);
    const margin = getRuntimeMarginMultiplier();
    return new Map(
      models.map((model) => [
        model.id,
        listPublicCreditRates(
          model.key,
          (sourcesByModel.get(model.id) ?? []).map((source) =>
            projectModelBillablePricingProfile(
              source,
              contracts.get(source.id) ?? [],
            ),
          ),
          margin,
        ),
      ]),
    );
  },
);
