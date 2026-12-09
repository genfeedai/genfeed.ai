import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ModelLifecycle, ModelProvider } from '@genfeedai/contracts';
import { platformTenantProof } from '@libs/prisma/platform-scope';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

interface ProviderRetirementModel {
  category: string;
  id: string;
  isDefault: boolean;
  key: string;
}

export interface ProviderRetirementResult {
  /** Categories whose default model is retired here and gets no successor. */
  categoriesLosingDefault: string[];
  isDryRun: boolean;
  models: ProviderRetirementModel[];
  provider: string;
  retiredAt: string | null;
}

const PROVIDERS = new Set<string>(Object.values(ModelProvider));

/**
 * Retire or restore a whole provider. Retiring sets `retiredAt` on its routing
 * setting, turns routing to it off and retires its platform models (lifecycle
 * RETIRED, inactive, never a default). The models list, organization
 * availability and the router already skip retired rows, and an organization
 * default that names one falls through to the registry default, so no
 * organization's settings are written. The deploy-time catalog sync keeps an
 * operator's RETIRED. Restoring clears `retiredAt` and turns routing back on;
 * each model comes back only through its own approval.
 */
@Traced()
@Injectable()
export class ProviderRetirementService {
  constructor(private readonly prisma: PrismaService) {}

  async retire(
    provider: string,
    isDryRun: boolean,
  ): Promise<ProviderRetirementResult> {
    this.assertKnownProvider(provider);
    return this.prisma.$transaction(
      async (transaction) => {
        const where = {
          AND: platformTenantProof(),
          isDeleted: false,
          lifecycle: { not: ModelLifecycle.RETIRED },
          organizationId: null,
          provider,
        };
        // sql-risk-audit: ignore unbounded-read -- one provider's platform catalog (organizationId null), a few hundred rows at most; every row is retired, so all are listed.
        const models = await transaction.model.findMany({
          orderBy: { key: 'asc' },
          select: { category: true, id: true, isDefault: true, key: true },
          where,
        });
        const categoriesLosingDefault = [
          ...new Set(
            models.filter((model) => model.isDefault).map((m) => m.category),
          ),
        ].sort();
        if (isDryRun) {
          const setting = await transaction.providerRoutingSetting.findUnique({
            where: { provider },
          });
          return {
            categoriesLosingDefault,
            isDryRun,
            models,
            provider,
            retiredAt: setting?.retiredAt?.toISOString() ?? null,
          };
        }
        const retiredAt = new Date();
        await transaction.providerRoutingSetting.upsert({
          create: { isActive: false, provider, retiredAt },
          update: { isActive: false, retiredAt },
          where: { provider },
        });
        // sql-risk-audit: ignore bulk-write-tenant-review -- superadmin provider retirement writes platform rows only (organizationId null) of the ids listed above; no organization's own model is touched.
        await transaction.model.updateMany({
          data: {
            isActive: false,
            isDefault: false,
            isLegacy: false,
            lifecycle: ModelLifecycle.RETIRED,
          },
          where: { ...where, id: { in: models.map((model) => model.id) } },
        });
        return {
          categoriesLosingDefault,
          isDryRun,
          models,
          provider,
          retiredAt: retiredAt.toISOString(),
        };
      },
      { isolationLevel: 'Serializable' },
    );
  }

  async restore(provider: string): Promise<{ provider: string }> {
    this.assertKnownProvider(provider);
    await this.prisma.providerRoutingSetting.upsert({
      create: { isActive: true, provider, retiredAt: null },
      update: { isActive: true, retiredAt: null },
      where: { provider },
    });
    return { provider };
  }

  async isRetired(provider: string): Promise<boolean> {
    const setting = await this.prisma.providerRoutingSetting.findUnique({
      select: { retiredAt: true },
      where: { provider },
    });
    return Boolean(setting?.retiredAt);
  }

  private assertKnownProvider(provider: string): void {
    if (!PROVIDERS.has(provider))
      throw new NotFoundException('Provider', provider);
  }
}
