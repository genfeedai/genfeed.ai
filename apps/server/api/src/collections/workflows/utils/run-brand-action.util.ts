import type { SystemWorkflowActionExecutor } from '@api/collections/workflows/system-workflow-runner.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';

/**
 * An action whose input names a brand runs only for a brand of the
 * organization of its run.
 */
export function holdToRunBrand(
  prisma: Pick<PrismaService, 'brand'>,
  execute: SystemWorkflowActionExecutor,
): SystemWorkflowActionExecutor {
  return async (action) => {
    const { brandId } = action.input;
    if (typeof brandId === 'string') {
      const brand = await prisma.brand.findFirst({
        select: { id: true },
        where: scopedWhere(action.context.organizationId, { id: brandId }),
      });
      if (!brand) {
        throw new Error('Brand not found in the organization of the workflow');
      }
    }
    return execute(action);
  };
}
