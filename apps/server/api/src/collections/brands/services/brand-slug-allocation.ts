import type { BrandDocument } from '@api/collections/brands/schemas/brand.schema';
import {
  isSlugUniqueConstraintError,
  MAX_SLUG_ALLOCATION_ATTEMPTS,
  nextSlugCandidate,
  slugAllocationBase,
} from '@api/collections/shared/slug-allocation.util';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';

const LOG_CONTEXT = { operation: 'create', service: 'BrandsService' };

/**
 * Inserts a brand under its preferred slug, or the next free one when another
 * request takes the slug first.
 */
export const insertWithFreeSlug = traced(
  'insertWithFreeSlug',
  async (
    preferredSlug: string,
    insert: (slug: string) => Promise<BrandDocument>,
    logger: Pick<LoggerService, 'error' | 'warn'>,
  ): Promise<BrandDocument> => {
    let lastError: unknown;
    for (let attempt = 0; attempt < MAX_SLUG_ALLOCATION_ATTEMPTS; attempt++) {
      const slug =
        attempt === 0
          ? preferredSlug
          : nextSlugCandidate(preferredSlug, attempt);
      try {
        const brand = await insert(slug);
        if (attempt > 0) {
          logger.warn('Brand slug race recovered with suffix', {
            ...LOG_CONTEXT,
            attempt,
            slug,
          });
        }
        return brand;
      } catch (error: unknown) {
        lastError = error;
        if (!isSlugUniqueConstraintError(error)) throw error;
        logger.warn('Brand slug unique constraint collision; retrying', {
          ...LOG_CONTEXT,
          attempt,
          slug,
        });
      }
    }
    logger.error('Brand slug allocation exhausted', {
      ...LOG_CONTEXT,
      attempts: MAX_SLUG_ALLOCATION_ATTEMPTS,
      base: slugAllocationBase(preferredSlug),
    });
    throw lastError instanceof Error
      ? lastError
      : new BadRequestException(
          'Unable to allocate a unique brand slug after concurrent retries',
        );
  },
);
