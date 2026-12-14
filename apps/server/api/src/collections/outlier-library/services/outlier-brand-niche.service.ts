import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { OutlierNiche } from '@genfeedai/contracts/interfaces';
import { classifyOutlierNiche } from '@genfeedai/helpers';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** The latest Trends preferences one run looks at. */
const MAX_PREFERENCES = 2_000;

const TERM_FIELDS = ['keywords', 'hashtags', 'categories'] as const;

function termsOf(config: unknown): string[] {
  if (!isRecord(config)) {
    return [];
  }
  return TERM_FIELDS.flatMap((field) => {
    const values = config[field];
    return Array.isArray(values)
      ? values.filter((value): value is string => typeof value === 'string')
      : [];
  });
}

/**
 * The niches brands on the platform are in, told from their Trends preferences
 * with the rules the outlier list uses for its own brand filter (#12356).
 *
 * The daily read is a platform job that serves every organization, so it reads
 * preferences across tenants on purpose. Only keys of the fixed niche list
 * leave this service: no term, brand or organization does.
 */
@Traced()
@Injectable()
export class OutlierBrandNicheService {
  constructor(private readonly prisma: PrismaService) {}

  async listNiches(): Promise<OutlierNiche[]> {
    // tenant-scope-ignore: platform sweep over every organization's preferences; only fixed niche keys are returned
    const preferences = await this.prisma.trendPreferences.findMany({
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      select: { config: true },
      take: MAX_PREFERENCES,
      where: {
        isDeleted: false,
        OR: [{ brandId: null }, { brand: { is: { isDeleted: false } } }],
        organization: { is: { isDeleted: false } },
      },
    });
    const niches = new Set<OutlierNiche>();
    for (const { config } of preferences) {
      const niche = classifyOutlierNiche(termsOf(config), { minMatches: 1 });
      if (niche) {
        niches.add(niche);
      }
    }
    return [...niches].sort();
  }
}
