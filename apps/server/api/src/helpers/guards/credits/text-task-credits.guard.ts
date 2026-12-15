import { CREDITS_KEY } from '@api/helpers/decorators/credits/credits.decorator';
import {
  CreditsGuard,
  type CreditsGuardRequest,
} from '@api/helpers/guards/credits/credits.guard';
import { scopedWhere } from '@api/index';
import {
  type TextTask,
  TextTaskModelService,
} from '@api/services/text-task-model/text-task-model.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { CreditsConfig } from '@genfeedai/contracts/interfaces';
import {
  applyDecorators,
  type CanActivate,
  type ExecutionContext,
  Injectable,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

const TEXT_TASK_KEY = 'textTask';

/**
 * Prices a `:postId` text route on the model saved for its task. The resolved
 * key stays on `request.creditsConfig`, and the route runs that same key.
 */
@Injectable()
export class TextTaskCreditsGuard implements CanActivate {
  constructor(
    private readonly creditsGuard: CreditsGuard,
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
    private readonly textTaskModel: TextTaskModelService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<CreditsGuardRequest>();
    const handler = context.getHandler();
    const creditsConfig = this.reflector.get<CreditsConfig>(
      CREDITS_KEY,
      handler,
    );
    const task = this.reflector.get<TextTask>(TEXT_TASK_KEY, handler);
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
    const modelKey = await this.textTaskModel.resolve(task, {
      brandId: post?.brandId,
      organizationId,
      platform: post?.platform,
    });

    const isAdmitted = await this.creditsGuard.admit(request, {
      ...creditsConfig,
      isBodyModelIgnored: true,
      modelKey,
    });
    if (request.creditsConfig) request.creditsConfig.modelKey = modelKey;
    return isAdmitted;
  }
}

/** Prices the route on the model saved for `task` instead of a fixed one. */
export const UseTextTaskCredits = (task: TextTask) =>
  applyDecorators(
    SetMetadata(TEXT_TASK_KEY, task),
    UseGuards(TextTaskCreditsGuard),
  );
