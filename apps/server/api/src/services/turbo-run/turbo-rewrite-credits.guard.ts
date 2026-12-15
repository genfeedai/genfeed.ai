import {
  CreditsGuard,
  type CreditsGuardRequest,
} from '@api/helpers/guards/credits/credits.guard';
import { scopedWhere } from '@api/index';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ActivitySource } from '@genfeedai/contracts';
import {
  BadRequestException,
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';

/**
 * Prices a Turbo rewrite at one call per distinct item on the saved rewriting
 * model, which the job then runs, and checks
 * the balance covers all of them. The background job reserves and settles each
 * item itself, so admission places no request-level hold.
 */
@Injectable()
export class TurboRewriteCreditsGuard implements CanActivate {
  constructor(
    private readonly creditsGuard: CreditsGuard,
    private readonly prisma: PrismaService,
    private readonly textTaskModel: TextTaskModelService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<CreditsGuardRequest>();
    const body = request.body?.data?.attributes ?? request.body;
    if (
      !Array.isArray(body?.itemIds) ||
      body.itemIds.length === 0 ||
      body.itemIds.length > 100 ||
      body.itemIds.some((id: unknown) => typeof id !== 'string')
    ) {
      throw new BadRequestException('Select between 1 and 100 Turbo run items');
    }
    const organizationId = request.user?.organizationId;
    const turboRun = organizationId
      ? await this.prisma.turboRun.findFirst({
          select: { brandId: true },
          where: scopedWhere(organizationId, { id: String(request.params.id) }),
        })
      : null;
    const modelKey = await this.textTaskModel.resolve('rewriting', {
      brandId: turboRun?.brandId,
      organizationId,
      userId: request.user?.userId ?? request.user?.id,
    });
    const admission = {
      ...request,
      body: {},
      creditsOutputCount: new Set(body.itemIds).size,
    };
    const result = await this.creditsGuard.admit(admission, {
      description: 'Turbo rewrite (text model)',
      isBodyModelIgnored: true,
      isReservationDeferred: true,
      modelKey,
      source: ActivitySource.POST_ENHANCEMENT,
    });
    if (admission.creditsConfig) {
      request.creditsConfig = { ...admission.creditsConfig, modelKey };
    }
    return result;
  }
}
