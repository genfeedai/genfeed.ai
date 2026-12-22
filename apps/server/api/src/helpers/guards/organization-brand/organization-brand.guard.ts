import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { assertOrganizationBrand } from '@api/authorization/brand-access/assert-organization-brand.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';

/** For `brands/:brandId/...` controllers: the brand in the path is the caller's. */
@Injectable()
export class OrganizationBrandGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { user: AuthenticatedUser }>();
    await assertOrganizationBrand(
      this.prisma,
      request.user.organizationId,
      String(request.params.brandId),
    );
    return true;
  }
}
