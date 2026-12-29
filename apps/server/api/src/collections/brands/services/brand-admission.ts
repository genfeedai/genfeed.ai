import { PlanLimitExceededException } from '@api/exceptions/business-logic.exception';
import { isCloudDeployment } from '@genfeedai/config';
import type { Prisma } from '@genfeedai/prisma';
import { runAcrossBrands } from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';

/**
 * Refuses one more brand once an organization holds as many as staff allow it.
 * A stored limit of 0 follows the plan, and every plan has unlimited brands.
 *
 * Call it inside the transaction that adds the brand. The no-change write locks
 * the organization's limit until that transaction ends, so two requests cannot
 * both take the last place: the second one waits and counts again, or fails
 * with a write conflict that a Serializable caller retries.
 */
export const verifyBrandAdmission = traced(
  'verifyBrandAdmission',
  async (
    tx: Prisma.TransactionClient,
    organizationId: string,
  ): Promise<void> => {
    if (!isCloudDeployment()) return;
    const [settings] = await tx.organizationSetting.updateManyAndReturn({
      data: { brandsLimit: { increment: 0 } },
      select: { brandsLimit: true },
      where: { brandsLimit: { gt: 0 }, organizationId },
    });
    if (!settings) return;
    // Every brand counts, also those the caller has no access to.
    const currentCount = await runAcrossBrands(() =>
      tx.brand.count({ where: { isDeleted: false, organizationId } }),
    );
    if (currentCount >= settings.brandsLimit) {
      throw new PlanLimitExceededException({
        currentCount,
        isException: true,
        limit: settings.brandsLimit,
        resource: 'brands',
        upgradeTier: null,
      });
    }
  },
);
