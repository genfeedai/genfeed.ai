import { CreativePatternsService } from '@api/collections/creative-patterns/creative-patterns.service';
import type { CreativePatternDocument } from '@api/collections/creative-patterns/schemas/creative-pattern.schema';
import { CacheService } from '@api/services/cache/cache.service';
import type { PatternType } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class PatternMatcherService {
  constructor(
    private readonly creativePatternsService: CreativePatternsService,
    private readonly cacheService: CacheService,
  ) {}

  async getTopPatternsForBrand(
    orgId: string,
    brandId: string,
    options?: { limit?: number; patternTypes?: PatternType[] },
  ): Promise<CreativePatternDocument[]> {
    const cacheKey = this.cacheService.generateKey(
      'brand-patterns',
      orgId,
      brandId,
    );

    return this.cacheService.getOrSet(
      cacheKey,
      async () =>
        this.creativePatternsService.findTopForBrand(orgId, brandId, options),
      { brandId, ttl: 3600 }, // 60 min cache
    );
  }
}
