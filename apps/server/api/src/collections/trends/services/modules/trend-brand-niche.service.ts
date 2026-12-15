import { BrandsService } from '@api/collections/brands/services/brands.service';
import { TrendPreferencesService } from '@api/collections/trends/services/trend-preferences.service';
import {
  buildBrandNicheMatchTerms,
  buildBrandNicheQueries,
} from '@api/collections/trends/utils/brand-niche.util';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface BrandNiche {
  brand: { id: string; label: string };
  /**
   * What a post or story is matched on. A brand with only a description gets
   * its individual words here: no topic holds a whole phrase of it.
   */
  matchTerms: string[];
  /** What to search for, strongest signal first. */
  terms: string[];
}

/**
 * Reads what one brand's niche is: the keywords, hashtags and categories of
 * its Trends preferences, else the words of its description.
 */
@Traced()
@Injectable()
export class TrendBrandNicheService {
  constructor(
    private readonly brandsService: BrandsService,
    private readonly trendPreferencesService: TrendPreferencesService,
  ) {}

  /** Null when the brand is not in the organization. */
  async read(
    organizationId: string,
    brandId: string,
  ): Promise<BrandNiche | null> {
    const [brand, preferences] = await Promise.all([
      this.brandsService.findOne({
        id: brandId,
        isDeleted: false,
        organizationId,
      }),
      this.trendPreferencesService.getPreferences(organizationId, brandId),
    ]);
    if (!brand) return null;
    const niche = {
      categories: preferences?.categories,
      description: brand.description,
      hashtags: preferences?.hashtags,
      keywords: preferences?.keywords,
    };
    return {
      brand: { id: String(brand.id), label: brand.label || String(brand.id) },
      matchTerms: buildBrandNicheMatchTerms(niche),
      terms: buildBrandNicheQueries(niche),
    };
  }

  /** Empty when the brand is missing or has set nothing to match. */
  async matchTerms(organizationId: string, brandId: string): Promise<string[]> {
    return (await this.read(organizationId, brandId))?.matchTerms ?? [];
  }

  /** The organization's brands, so a caller that names none can pick one. */
  async listChoices(
    organizationId: string,
  ): Promise<Array<{ id: string; label: string }>> {
    const brands = await this.brandsService.find({
      isDeleted: false,
      organizationId,
    });
    return brands.map((brand) => ({
      id: String(brand.id),
      label: brand.label || String(brand.id),
    }));
  }
}
