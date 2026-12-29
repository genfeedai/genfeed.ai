import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { AgentStrategySnapshot } from '@api/collections/workflows/services/agent-autopilot-workflow.service';
import { isCloudDeployment } from '@genfeedai/config';
import { traced } from '@libs/tracing/traced';
import { ForbiddenException } from '@nestjs/common';

/**
 * Whether the person an agent runs for still has its brand, or any brand for an
 * agent without one. Every tool of a run without it would be refused after the
 * run had already cost credits. Self-hosted has no member brands.
 */
export const hasStrategyBrand = traced(
  'hasStrategyBrand',
  async (
    brandAccess: Pick<BrandAccessService, 'distributionBrandIds'>,
    {
      brandId,
      organizationId,
      userId,
    }: Pick<AgentStrategySnapshot, 'brandId' | 'organizationId' | 'userId'>,
  ): Promise<boolean> => {
    if (!isCloudDeployment()) return true;
    try {
      const allowed = await brandAccess.distributionBrandIds({
        organizationId,
        userId,
      });
      if (!allowed) return true;
      return brandId ? allowed.includes(brandId) : allowed.length > 0;
    } catch (error: unknown) {
      // They left the organization.
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  },
);
