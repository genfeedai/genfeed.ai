import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { findRecordOutsideBrands } from '@api/collections/api-keys/utils/find-record-outside-brands.util';
import { toWorkflowSchedulePrincipal } from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import type { IRequestContext } from '@api/common/interfaces/request-context.interface';
import { WITHOUT_BRAND_LIMIT_KEY } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { assertRequestWithinKeyBrands } from '@api/helpers/utils/auth/assert-within-key-brands.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isPublicRoute } from '@libs/decorators/public.decorator';
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

type AssignedBrandsRequest = Omit<Request, 'user'> & {
  context?: Partial<IRequestContext>;
  user?: AuthenticatedUser;
};

/**
 * Global guard of every signed-in route, except the ones named with
 * `@WithoutBrandLimit()`. It gives the request of a member limited to some
 * brands the brand limit a brand-limited API key carries: their brands, plus
 * the characters and Library elements shared with those.
 * `BrandLimitInterceptor` then holds every query to that, and no shared cache is
 * read or written. A key is narrowed to what its member sees. A member without a
 * brand is refused. Owners, admins, unrestricted keys and self-hosted installs
 * are left as they were.
 */
@Injectable()
export class AssignedBrandsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly brandAccess: BrandAccessService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const targets = [context.getHandler(), context.getClass()];
    if (
      isPublicRoute(this.reflector, context) ||
      this.reflector.getAllAndOverride(WITHOUT_BRAND_LIMIT_KEY, targets)
    ) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AssignedBrandsRequest>();
    const user = request.user;
    if (!user?.organizationId || getIsSuperAdmin(user, request)) {
      return true;
    }

    const organizationId =
      typeof request.params?.organizationId === 'string'
        ? request.params.organizationId
        : user.organizationId;
    const limit = await this.brandAccess.assignedBrandLimit({
      ...toWorkflowSchedulePrincipal(user),
      organizationId,
    });
    if (!limit) {
      return true;
    }

    const brandIds = [...limit.brandIds];
    await assertRequestWithinKeyBrands(request, limit, (ids, usable) =>
      findRecordOutsideBrands(
        this.prisma,
        organizationId,
        brandIds,
        ids,
        usable,
      ),
    );
    const brandId = brandIds.includes(user.brandId)
      ? user.brandId
      : brandIds[0];
    request.user = {
      ...user,
      allowedBrandIds: brandIds,
      brandId,
      sharedCharactersIn: limit.sharedCharactersIn,
    };
    // Reads take their default brand from the request context first.
    if (request.context) {
      request.context = { ...request.context, brandId };
    }
    return true;
  }
}
