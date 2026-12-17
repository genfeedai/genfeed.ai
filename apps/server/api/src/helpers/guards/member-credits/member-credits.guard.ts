import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { MembersService } from '@api/collections/members/services/members.service';
import { assertSeatAvailable } from '@api/collections/members/services/seat-admission';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import {
  getIsSuperAdmin,
  getSubscriptionTier,
} from '@api/helpers/utils/auth/auth.util';
import { isCloudDeployment } from '@genfeedai/config';
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';

@Injectable()
export class MemberCreditsGuard implements CanActivate {
  constructor(
    private readonly organizationSettingsService: OrganizationSettingsService,
    private readonly membersService: MembersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Self-hosted/community deployments have no billing or seat concept.
    if (!isCloudDeployment()) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const user = (request as unknown as { user: User }).user;

    if (getIsSuperAdmin(user, request)) {
      return true;
    }

    // Express 5 route params can be repeated, so a param reads as
    // `string | string[]`. Tenant lookups take a single id.
    const routeOrganizationId =
      request.params.organizationId || request.params.id;
    const organizationId =
      (Array.isArray(routeOrganizationId)
        ? routeOrganizationId[0]
        : routeOrganizationId) || user.organizationId;

    const [settings, activeMembersCount] = await Promise.all([
      this.organizationSettingsService.findOne({
        organizationId: organizationId,
      }),
      this.membersService.count({
        isActive: true,
        isDeleted: false,
        organizationId: organizationId,
      }),
    ]);

    const tier =
      settings?.subscriptionTier ?? getSubscriptionTier(user, request);
    assertSeatAvailable(tier, settings?.seatsLimit, activeMembersCount);
    return true;
  }
}
