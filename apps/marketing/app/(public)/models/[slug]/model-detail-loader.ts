import { modelSlugFromKey } from '@genfeedai/contracts/constants';
import type { PublicModelDetail } from '@genfeedai/contracts/interfaces';
import {
  getPublicModels,
  type PublicModelCatalogItem,
} from '@public/models/models-loader';
import { EnvironmentService } from '@services/core/environment.service';
import { cache } from 'react';

function isPublicModelDetail(value: unknown): value is PublicModelDetail {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === 'string' &&
    typeof record.key === 'string' &&
    typeof record.slug === 'string' &&
    typeof record.label === 'string' &&
    typeof record.category === 'string' &&
    typeof record.provider === 'string' &&
    Array.isArray(record.providers) &&
    Array.isArray(record.creditRates)
  );
}

function synthesizeFromCatalogItem(
  item: PublicModelCatalogItem,
): PublicModelDetail {
  const slug = modelSlugFromKey(item.key);
  return {
    aspectRatios: item.aspectRatios,
    capabilities: item.capabilities,
    category: item.category,
    ...(item.costTier ? { costTier: item.costTier } : {}),
    creditRates: item.creditRates,
    ...(item.defaultAspectRatio
      ? { defaultAspectRatio: item.defaultAspectRatio }
      : {}),
    ...(item.defaultDuration !== undefined
      ? { defaultDuration: item.defaultDuration }
      : {}),
    ...(item.description ? { description: item.description } : {}),
    durations: item.durations,
    hasAudioToggle: false,
    hasEndFrame: false,
    hasResolutionOptions: false,
    id: item.id,
    isDefault: item.isDefault,
    isHighlighted: item.isHighlighted,
    key: item.key,
    label: item.label,
    ...(item.maxOutputs !== undefined ? { maxOutputs: item.maxOutputs } : {}),
    pricingType: item.durations.length > 0 ? 'per-second' : 'flat',
    provider: item.provider,
    providers: [
      {
        endpoint: item.key,
        id: `catalog-${item.id}`,
        isActive: true,
        isPrimary: true,
        provider: item.provider,
      },
    ],
    ...(item.qualityTier ? { qualityTier: item.qualityTier } : {}),
    recommendedFor: item.recommendedFor,
    slug,
    ...(item.speedTier ? { speedTier: item.speedTier } : {}),
    supportsFeatures: item.supportsFeatures,
  };
}

/**
 * Load one public model detail document (metadata, credit prices and the
 * providers that serve it) from the live public API. Falls back to
 * the cached public catalog list when the detail endpoint is not yet deployed
 * or transiently unavailable so known model slugs remain reachable.
 */
export const getPublicModelDetail = cache(
  async (slug: string): Promise<PublicModelDetail | null> => {
    const trimmed = slug.trim().toLowerCase();
    if (!trimmed) return null;

    try {
      const response = await fetch(
        `${EnvironmentService.apiEndpoint}/public/models/${encodeURIComponent(trimmed)}`,
        { next: { revalidate: 300 } },
      );

      if (response.ok) {
        const payload: unknown = await response.json();
        if (isPublicModelDetail(payload)) {
          return payload;
        }
      }
    } catch {
      // Fall through to public catalog fallback below.
    }

    const catalog = await getPublicModels();
    if (!catalog) return null;

    const matched = catalog.find(
      (item) => modelSlugFromKey(item.key) === trimmed,
    );
    return matched ? synthesizeFromCatalogItem(matched) : null;
  },
);
