import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  hasResolutionOptions,
  videoResolutionError,
} from '@genfeedai/helpers/media/video-resolution/video-resolution.helper';
import { traced } from '@libs/tracing/traced';

/** Validate explicit sizes before quoting, funding or submitting the action. */
export const assertWorkflowVideoResolution = traced(
  'assertWorkflowVideoResolution',
  async (
    prisma: PrismaService | undefined,
    organizationId: string,
    model: string,
    resolution: unknown,
  ): Promise<void> => {
    if (resolution == null) return;
    const row =
      !hasResolutionOptions(model) && prisma
        ? await prisma.model.findFirst({
            where: {
              key: model,
              isDeleted: false,
              OR: [{ organizationId }, { organizationId: null }],
            },
            select: { resolutions: true },
          })
        : undefined;
    const error = videoResolutionError(
      { key: model, resolutions: row?.resolutions },
      resolution,
    );
    if (error) throw new BusinessLogicException(error);
  },
);
