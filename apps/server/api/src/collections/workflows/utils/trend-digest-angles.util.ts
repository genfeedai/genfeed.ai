import type { TrendsService } from '@api/collections/trends/services/trends.service';
import type { TrendDigestItem } from '@genfeedai/helpers';
import { traced } from '@libs/tracing/traced';

/**
 * Says why each digest row fits the brand and gives it a post idea. A failed or
 * partial answer leaves those rows without an idea; it never drops them.
 */
export const addTrendDigestAngles = traced(
  'addTrendDigestAngles',
  async (
    trends: Pick<TrendsService, 'generateDigestAngles'>,
    items: TrendDigestItem[],
    brand: { description?: string; label: string },
  ): Promise<TrendDigestItem[]> => {
    if (items.length === 0) {
      return items;
    }
    const angles = await trends.generateDigestAngles(items, {
      description: brand.description,
      label: brand.label,
    });
    return items.map((item, index) => {
      const angle = angles.get(index);
      return angle
        ? {
            ...item,
            angle: angle.angle,
            postIdea: {
              caption: angle.caption,
              format: angle.format,
              hook: angle.hook,
            },
          }
        : item;
    });
  },
);
