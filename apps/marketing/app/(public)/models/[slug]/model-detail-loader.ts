import type { PublicModelDetail } from '@genfeedai/contracts/interfaces';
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
    Array.isArray(record.priceHistory)
  );
}

/**
 * Load one public model detail document (metadata, multi-provider offers,
 * active promos, and price history) from the live public API.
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

      if (!response.ok) {
        return null;
      }

      const payload: unknown = await response.json();
      return isPublicModelDetail(payload) ? payload : null;
    } catch {
      return null;
    }
  },
);
