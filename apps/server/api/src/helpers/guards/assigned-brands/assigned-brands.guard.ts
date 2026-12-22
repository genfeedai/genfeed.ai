import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { findRecordOutsideBrands } from '@api/collections/api-keys/utils/find-record-outside-brands.util';
import { toWorkflowSchedulePrincipal } from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import { ASSIGNED_BRANDS_ONLY_KEY } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { API_KEY_BRAND_LIMIT_REFUSED_KEY } from '@api/helpers/guards/api-key/api-key.guard';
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

    const targets = [context.getHandler(), context.getClass()];
    if (!this.isMarked(ASSIGNED_BRANDS_ONLY_KEY, targets)) {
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
    if (this.isMarked(API_KEY_BRAND_LIMIT_REFUSED_KEY, targets)) {
      throw new ForbiddenException(
        'This data belongs to the whole organization. Ask an owner or admin.',
      );
    }

    await assertRequestWithinKeyBrands(request, brandIds, (ids) =>
      findRecordOutsideBrands(this.prisma, organizationId, brandIds, ids),
    );
    request.user = {
      ...user,
      allowedBrandIds: brandIds,
      brandId: brandIds.includes(user.brandId) ? user.brandId : brandIds[0],
    };
    return true;
  }

  private isMarked(
    key: string,
    targets: Parameters<Reflector['getAllAndOverride']>[1],
  ): boolean {
    return (
      this.reflector.getAllAndOverride<boolean | undefined>(key, targets) ===
      true
    );
  }
}
