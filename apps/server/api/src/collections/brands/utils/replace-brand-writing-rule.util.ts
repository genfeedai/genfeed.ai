import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { readRecordOrEmpty as readRecord } from '@api/shared/utils/object/read-record-or-empty.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { type Prisma, toPrismaJson } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/** A sibling setting saved meanwhile is retried this often. */
const MAX_ATTEMPTS = 3;

export type ReplaceWritingRuleOutcome = 'replaced' | 'missing' | 'busy';

/** The brand voice writing rules stored on a brand's agent config. */
export function readBrandWritingRules(agentConfig: unknown): string[] {
  const rules = readRecord(readRecord(agentConfig).voice).writingRules;
  return Array.isArray(rules)
    ? rules.filter((rule): rule is string => typeof rule === 'string')
    : [];
}

/**
 * Swaps one brand voice writing rule, only while that exact rule is still
 * there. The write is conditional on the config it read, so it never
 * overwrites a change made meanwhile. The caller invalidates brand caches.
 */
export const replaceBrandWritingRule = traced(
  'replaceBrandWritingRule',
  async (
    prisma: Pick<PrismaService, 'brand'>,
    params: {
      brandId: string;
      organizationId: string;
      from: string;
      to: string;
    },
  ): Promise<ReplaceWritingRuleOutcome> => {
    const { brandId, organizationId, from, to } = params;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const brand = await prisma.brand.findFirst({
        select: { agentConfig: true },
        where: scopedWhere(organizationId, { id: brandId }),
      });
      const rules = readBrandWritingRules(brand?.agentConfig);
      if (!brand || !rules.includes(from)) {
        return 'missing';
      }
      const config = readRecord(brand.agentConfig);
      const result = await prisma.brand.updateMany({
        data: {
          agentConfig: toPrismaJson({
            ...config,
            voice: {
              ...readRecord(config.voice),
              writingRules: rules.map((rule) => (rule === from ? to : rule)),
            },
          }),
        },
        where: scopedWhere(organizationId, {
          agentConfig: {
            equals: brand.agentConfig as Prisma.InputJsonValue,
          },
          id: brandId,
        }),
      });
      if (result.count === 1) {
        return 'replaced';
      }
    }
    return 'busy';
  },
);
