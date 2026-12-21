import type { CreateModelDto } from '@api/collections/models/dto/create-model.dto';
import { buildTrainedModelKey } from '@api/collections/models/utils/model-key.util';
import {
  type ModelCategory,
  ModelProvider,
  PricingType,
} from '@genfeedai/contracts';
import { TRAINED_MODEL_IMAGE_RATE } from '@genfeedai/pricing';

// Off the public create contract: only a trained model's registration sets the
// rate it is priced at.
export type RegistryCreateInput = CreateModelDto & {
  pricingType?: PricingType;
  providerCostUsd?: number;
};

export type TrainedModelRegistration = {
  category: ModelCategory;
  label: string;
  organizationId: string;
  organizationSlug: string;
  parentFeatures: string[];
  parentModelId?: string;
  trainingId: string;
  trainingSlug: string;
  triggerWord?: string;
  /** The trained Replicate version (`owner/name:sha256`) the model runs. */
  version: string;
};

export function buildTrainedModelCreateInput(
  registration: TrainedModelRegistration,
): RegistryCreateInput {
  return {
    category: registration.category,
    // Priced from the reviewed provider rate, never the parent's credits.
    cost: 0,
    endpoint: registration.version,
    externalId: registration.version,
    isActive: true,
    isDefault: false,
    isPublic: false,
    key: buildTrainedModelKey(
      registration.organizationSlug,
      registration.trainingSlug,
    ),
    label: registration.label,
    organizationId: registration.organizationId,
    parentModelId: registration.parentModelId,
    pricingType: PricingType.FLAT,
    // The trained version lives in Genfeed's Replicate account.
    provider: ModelProvider.REPLICATE,
    providerCostUsd: TRAINED_MODEL_IMAGE_RATE.unitPriceUsd,
    supportsFeatures: Array.from(
      new Set([...registration.parentFeatures, 'lora-weights', 'trigger-word']),
    ),
    trainingId: registration.trainingId,
    trigger: registration.triggerWord,
    triggerWord: registration.triggerWord,
  };
}
