import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { findRecordOutsideBrands } from '@api/collections/api-keys/utils/find-record-outside-brands.util';
import { toWorkflowSchedulePrincipal } from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import type { IRequestContext } from '@api/common/interfaces/request-context.interface';
import { ASSIGNED_BRANDS_ONLY_KEY } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { assertRequestWithinKeyBrands } from '@api/helpers/utils/auth/assert-within-key-brands.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

type AssignedBrandsRequest = Omit<Request, 'user'> & {
  context?: Partial<IRequestContext>;
  user?: AuthenticatedUser;
};

/**
 * Global guard for `@AssignedBrandsOnly()` routes. It gives the request of a
 * member limited to some brands the same brand limit a brand-limited API key
 * carries, so `BrandLimitInterceptor` holds every query to those brands and no
 * shared cache is read or written. Owners, admins, unrestricted keys and
 * self-hosted installs are left as they were.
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

    const isMarked = this.reflector.getAllAndOverride<boolean | undefined>(
      ASSIGNED_BRANDS_ONLY_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isMarked !== true) {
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
    const brandIds = await this.brandAccess.distributionBrandIds({
      ...toWorkflowSchedulePrincipal(user),
      organizationId,
    });
    if (!brandIds) {
      return true;
    }
    if (brandIds.length === 0) {
      throw new ForbiddenException('No brand is assigned to you');
    }

    await assertRequestWithinKeyBrands(request, brandIds, (ids) =>
      findRecordOutsideBrands(this.prisma, organizationId, brandIds, ids),
    );
    const brandId = brandIds.includes(user.brandId)
      ? user.brandId
      : brandIds[0];
    request.user = { ...user, allowedBrandIds: brandIds, brandId };
    // Reads take their default brand from the request context first.
    if (request.context) {
      request.context = { ...request.context, brandId };
    }
    return true;
  }
}
