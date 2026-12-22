import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
/**
 * Organizations Members Controller
 * Handles organization membership management:
 * - List organization members
 * - Add new members/invite users
 * - Update member roles and permissions
 * - Remove members
 * - Manage member settings
 */

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { InviteMemberDto } from '@api/collections/members/dto/invite-member.dto';
import { UpdateMemberDto } from '@api/collections/members/dto/update-member.dto';
import { InvitationService } from '@api/collections/members/services/invitation.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { assertMembershipChangeAllowed } from '@api/collections/members/utils/member-role-authority.util';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { MemberCreditsGuard } from '@api/helpers/guards/member-credits/member-credits.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { resolveApiKeyEffectiveMemberRole } from '@api/helpers/utils/auth/api-key-role.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  returnNotFound,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { handleQuerySort } from '@api/helpers/utils/sort/sort.util';
import { isCloudDeployment } from '@genfeedai/config';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import { hasAllBrandAccess } from '@genfeedai/contracts/constants';
import type { JsonApiCollectionResponse } from '@genfeedai/contracts/interfaces';
import {
  MemberInvitationSerializer,
  MemberSerializer,
} from '@genfeedai/serializers';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

const TRAILING_SLASH_PATTERN = /\/$/;

@AutoSwagger()
@ApiTags('organizations')
@ApiBearerAuth()
@Controller('organizations')
@UseGuards(RolesGuard)
export class OrganizationsMembersController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    private readonly membersService: MembersService,
    private readonly organizationsService: OrganizationsService,
    private readonly configService: ConfigService,
    private readonly invitationService: InvitationService,
    private readonly brandsService: BrandsService,
    private readonly brandAccessService: BrandAccessService,
  ) {}

  @Get(':organizationId/members')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findAllMembers(
    @Req() request: Request,
    @Param('organizationId') organizationId: string,
    @Query() query: BaseQueryDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiCollectionResponse> {
    this.assertOrganizationScope(user, organizationId);
    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    const isDeleted = QueryDefaultsUtil.getIsDeletedDefault(query.isDeleted);
    const data = await this.membersService.findAll(
      {
        include: {
          brands: { where: await this.brandAccessService.predicate(user) },
          role: true,
          user: {
            select: {
              id: true,
              avatar: true,
              email: true,
              firstName: true,
              lastName: true,
              handle: true,
            },
          },
        },
        orderBy: handleQuerySort(query.sort),
        where: {
          isDeleted,
          organizationId,
        },
      },
      options,
    );
    return serializeCollection(request, MemberSerializer, data);
  }

  @Post(':organizationId/members')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @UseGuards(MemberCreditsGuard)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async inviteMember(
    @Req() request: Request,
    @Param('organizationId') organizationId: string,
    @Body() inviteDto: InviteMemberDto,
    @CurrentUser() user: User,
  ) {
    this.assertOrganizationScope(user, organizationId);
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url, {
      emailDomain: inviteDto.email.split('@')[1] ?? 'unknown',
      params: { organizationId },
    });

    const organization = await this.organizationsService.findOne({
      id: organizationId,
    });
    if (!organization) {
      return returnNotFound(this.constructorName, organizationId);
    }

    // Without a role the invitation gets the default member role.
    let roleKey: string = MemberRole.USER;
    if (inviteDto.roleId) {
      ({ roleKey } = await this.membersService.resolveRoleAssignment(
        inviteDto.roleId,
      ));
      await this.assertMembershipChangeAllowed(request, user, organizationId, {
        nextRoleKey: roleKey,
      });
    }

    const brandIds = await this.resolveOrganizationBrandIds(
      organizationId,
      inviteDto.brandIds,
    );
    await this.assertInvitationGrantsBrand(organizationId, roleKey, brandIds);

    const invitedByUserId = this.getInvitedByUserId(user, organization);
    const invitation = await this.invitationService.createInvitation({
      brandIds,
      defaultRoleKey: 'user',
      email: inviteDto.email,
      firstName: inviteDto.firstName,
      invitedByUserId,
      lastName: inviteDto.lastName,
      organizationId,
      redirectUrl: this.getInvitationRedirectUrl(organizationId),
      roleId: inviteDto.roleId,
    });

    return serializeSingle(request, MemberInvitationSerializer, invitation);
  }

  @Patch(':organizationId/members/:memberId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async updateMember(
    @Req() request: Request,
    @Param('organizationId') organizationId: string,
    @Param('memberId') memberId: string,
    @Body() updateMemberDto: UpdateMemberDto,
    @CurrentUser() user: User,
  ) {
    this.assertOrganizationScope(user, organizationId);
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url, {
      params: { memberId, organizationId },
      updateMemberDto,
    });

    // Verify organization exists
    const organization = await this.organizationsService.findOneSelect(
      { id: organizationId },
      { id: true },
    );
    if (!organization) {
      return returnNotFound('Organization', organizationId);
    }

    // Verify member exists and belongs to this organization
    const member = await this.membersService.findOneSelect(
      {
        id: memberId,
        organizationId,
        // Explicit undefined opts out of BaseService's live-only default for restore.
        isDeleted: updateMemberDto.isDeleted === false ? undefined : false,
      },
      { id: true },
    );

    if (!member) {
      return returnNotFound('Member', memberId);
    }

    const isMembershipChange =
      updateMemberDto.roleId !== undefined ||
      updateMemberDto.isActive !== undefined ||
      updateMemberDto.isDeleted !== undefined;
    if (isMembershipChange) {
      const [targetRoleKey, nextRole] = await Promise.all([
        // Soft-deleted included: restoring an owner is an owner change too.
        this.membersService.findMembershipRoleKey(organizationId, {
          id: memberId,
        }),
        updateMemberDto.roleId
          ? this.membersService.resolveRoleAssignment(updateMemberDto.roleId)
          : Promise.resolve(null),
      ]);
      await this.assertMembershipChangeAllowed(request, user, organizationId, {
        nextRoleKey: nextRole?.roleKey,
        targetRoleKey,
      });
    }

    let memberUpdate = updateMemberDto;

    if (updateMemberDto.brandIds !== undefined) {
      memberUpdate = {
        ...updateMemberDto,
        brandIds: await this.resolveOrganizationBrandIds(
          organizationId,
          updateMemberDto.brandIds,
        ),
      };
    }

    const updatedMember = await this.membersService.patch(
      memberId,
      memberUpdate,
      [
        {
          path: 'user',
          select: ['id', 'avatar', 'email', 'firstName', 'lastName', 'handle'],
        },
        { path: 'role' },
        { path: 'brands', where: { organizationId, isDeleted: false } },
      ],
    );

    return serializeSingle(request, MemberSerializer, updatedMember);
  }

  /**
   * A hosted member outside the owner and admin roles reaches only the brands
   * they are given, so an invitation without one would join them to nothing.
   * An organization with no brand yet has none to give.
   */
  private async assertInvitationGrantsBrand(
    organizationId: string,
    roleKey: string,
    brandIds: string[],
  ): Promise<void> {
    if (
      brandIds.length > 0 ||
      hasAllBrandAccess(roleKey) ||
      !isCloudDeployment()
    ) {
      return;
    }

    const brand = await this.brandsService.findOne({
      isDeleted: false,
      organizationId,
    });
    if (brand) {
      throw new HttpException(
        {
          detail: 'Pick at least one brand for this role',
          title: 'Brands required',
        },
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  /**
   * De-duplicates the brand ids and proves each is a live brand of the
   * organization, so an invitation or member edit can never grant access to
   * another organization's brand.
   */
  private async resolveOrganizationBrandIds(
    organizationId: string,
    requestedBrandIds: string[] | undefined,
  ): Promise<string[]> {
    const brandIds = [...new Set(requestedBrandIds ?? [])];
    if (brandIds.length === 0) {
      return brandIds;
    }

    const validBrands = await this.brandsService.findAll(
      {
        where: {
          id: { in: brandIds },
          isDeleted: false,
          organizationId,
        },
      },
      { customLabels, pagination: false },
    );

    if (validBrands.docs.length !== brandIds.length) {
      throw new HttpException(
        {
          detail: 'One or more brands do not belong to this organization',
          title: 'Invalid brands',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    return brandIds;
  }

  private getInvitedByUserId(
    user: User,
    organization: { userId?: unknown },
  ): string {
    const userId =
      this.toIdString(user.userId ?? user.id) ??
      this.toIdString(organization.userId);

    if (!userId) {
      throw new HttpException(
        {
          detail: 'Unable to resolve inviting user',
          title: 'Bad Request',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    return String(userId);
  }

  /**
   * RolesGuard proved the caller is an owner or admin; changes that grant the
   * owner role or touch an owner's membership also need the caller to be an
   * owner. Reads the caller's role the way RolesGuard does (`roleId -> Role`,
   * API-key cap applied).
   */
  private async assertMembershipChangeAllowed(
    request: Request,
    user: User,
    organizationId: string,
    change: { nextRoleKey?: string | null; targetRoleKey?: string | null },
  ): Promise<void> {
    const isSuperAdmin = getIsSuperAdmin(user, request);
    const actorUserId = this.toIdString(user.userId ?? user.id);
    const actorRoleKey =
      isSuperAdmin || !actorUserId
        ? null
        : await this.membersService.findMembershipRoleKey(organizationId, {
            isActive: true,
            isDeleted: false,
            userId: actorUserId,
          });
    assertMembershipChangeAllowed({
      ...change,
      actorRole: actorRoleKey
        ? resolveApiKeyEffectiveMemberRole(user, actorRoleKey as MemberRole)
        : null,
      isSuperAdmin,
    });
  }

  private assertOrganizationScope(user: User, organizationId: string): void {
    const callerOrganizationId = this.toIdString(user.organizationId);

    if (!callerOrganizationId || callerOrganizationId !== organizationId) {
      throw new NotFoundException('Organization not found');
    }
  }

  private toIdString(value: unknown): string | undefined {
    if (typeof value === 'string') {
      return value;
    }

    return undefined;
  }

  private getInvitationRedirectUrl(organizationId: string): string | undefined {
    const appUrl = this.configService.get('GENFEEDAI_APP_URL');

    if (typeof appUrl !== 'string' || appUrl.length === 0) {
      return undefined;
    }

    return `${appUrl.replace(TRAILING_SLASH_PATTERN, '')}/login?org=${organizationId}`;
  }
}
