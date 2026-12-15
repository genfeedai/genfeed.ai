import {
  CREDITS_KEY,
  type RouteCreditsConfig,
} from '@api/helpers/decorators/credits/credits.decorator';
import type { CreditsGuardRequest } from '@api/helpers/guards/credits/credits.guard';
import { scopedWhere } from '@api/index';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

/**
 * Resolves the model saved for a `:postId` route's `textTask`. List it before
 * `CreditsGuard`, which prices that model and leaves its key on
 * `request.creditsConfig` for the route to run.
 */
@Injectable()
export class TextTaskModelGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
    private readonly textTaskModel: TextTaskModelService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<CreditsGuardRequest>();
    const task = this.reflector.get<RouteCreditsConfig | undefined>(
      CREDITS_KEY,
      context.getHandler(),
    )?.textTask;
    if (!task) throw new Error('TextTaskModelGuard needs a @Credits textTask');

    const organizationId = request.user?.organizationId;
    // A post outside the organization prices on the organization's default;
    // the route then refuses it.
    const post = organizationId
      ? await this.prisma.post.findFirst({
          select: { brandId: true, platform: true },
          where: scopedWhere(organizationId, {
            id: String(request.params.postId),
          }),
        })
      : null;
    request.textTaskModelKey = await this.textTaskModel.resolve(task, {
      brandId: post?.brandId,
      organizationId,
      platform: post?.platform,
      userId: request.user?.userId ?? request.user?.id,
    });
    return true;
  }
}
