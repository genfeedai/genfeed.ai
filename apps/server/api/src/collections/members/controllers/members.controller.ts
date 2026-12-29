import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { InvitationsQueryDto } from '@api/collections/members/dto/invitations-query.dto';
import { InvitationService } from '@api/collections/members/services/invitation.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { buildMemberOrderBy } from '@api/collections/members/utils/member-list-order.util';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { SearchBaseQueryDto } from '@api/helpers/dto/search-base-query.dto';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  returnNotFound,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { buildSearchWhere } from '@api/helpers/utils/search-where/search-where.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { scopedWhere } from '@api/index';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import type { JsonApiCollectionResponse } from '@genfeedai/contracts/interfaces';
import {
  MemberInvitationSerializer,
  MemberSerializer,
} from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

@WithoutBrandLimit('organization-directory')
@AutoSwagger()
@Controller('members')
@UseGuards(RolesGuard)
export class MembersController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly membersService: MembersService,
    private readonly invitationService: InvitationService,
    readonly _loggerService: LoggerService,
    private readonly brandAccessService: BrandAccessService,
  ) {}

  /**
   * GET /members — the roster of the caller's session organization, with the
   * user, role and brand assignments each row renders. Scoped by organization,
   * never by the caller's own user id (that returned the caller's memberships
   * across every org they belong to, with no names).
   */
  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findAll(
    @Query() query: SearchBaseQueryDto,
    @Req() request: Request,
    @CurrentUser() user: User,
  ): Promise<JsonApiCollectionResponse> {
    const { organizationId } = CollectionFilterUtil.resolveListOrganizationId(
      query,
      user,
      request,
    );

    if (!isEntityId(organizationId)) {
      return returnNotFound(this.constructorName, 'organization');
    }

    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    const isDeleted = QueryDefaultsUtil.getIsDeletedDefault(query.isDeleted);
    const data = await this.membersService.findAll(
      {
        include: {
          brands: {
            select: { id: true, label: true, slug: true },
            where: await this.brandAccessService.predicate({
              ...user,
              organizationId,
            }),
          },
          role: true,
          // Colleagues see identity only — never another member's settings,
          // onboarding state or platform role.
          user: {
            select: {
              avatar: true,
              email: true,
              firstName: true,
              handle: true,
              id: true,
              lastName: true,
            },
          },
        },
        orderBy: buildMemberOrderBy(query.sort),
        where: {
          ...scopedWhere(organizationId, { isDeleted }),
          ...buildSearchWhere(query.search, {
            relations: {
              user: ['email', 'firstName', 'handle', 'lastName'],
            },
          }),
        },
      },
      options,
    );
    return serializeCollection(request, MemberSerializer, data);
  }

  /**
   * GET /members/invitations
   * List invitations for the current organization, optionally filtered by status.
   */
  @TenantReadPolicy('selected')
  @Get('invitations')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async listInvitations(
    @Req() request: Request,
    @Query() query: InvitationsQueryDto,
    @CurrentUser() user: User,
  ): Promise<unknown> {
    const orgId = resolveTenantReadScope(user).organizationId;

    if (!orgId) {
      throw new HttpException(
        { detail: 'Organization not found in metadata', title: 'Bad Request' },
        HttpStatus.BAD_REQUEST,
      );
    }

    const invitations = await this.invitationService.listInvitations(
      orgId,
      query.status,
      { limit: query.limit, page: query.page },
    );

    return serializeCollection(
      request,
      MemberInvitationSerializer,
      invitations,
    );
  }

  /**
   * DELETE /members/invitations/:invitationId
   * Revoke a pending invitation.
   */
  @Delete('invitations/:invitationId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async revokeInvitation(
    @Req() request: Request,
    @Param('invitationId') invitationId: string,
    @CurrentUser() user: User,
  ): Promise<unknown> {
    const orgId = user.organizationId;

    if (!orgId) {
      throw new HttpException(
        { detail: 'Organization not found in metadata', title: 'Bad Request' },
        HttpStatus.BAD_REQUEST,
      );
    }

    const invitation = await this.invitationService.revokeInvitation(
      invitationId,
      orgId,
    );

    return serializeSingle(request, MemberInvitationSerializer, invitation);
  }

  /**
   * POST /members/invitations/:invitationId/resend
   * Resend a pending invitation email.
   */
  @Post('invitations/:invitationId/resend')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async resendInvitation(
    @Req() request: Request,
    @Param('invitationId') invitationId: string,
    @CurrentUser() user: User,
  ): Promise<unknown> {
    const orgId = user.organizationId;

    if (!orgId) {
      throw new HttpException(
        { detail: 'Organization not found in metadata', title: 'Bad Request' },
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!(user.userId ?? user.id)) {
      throw new HttpException(
        { detail: 'Inviting user not found in metadata', title: 'Bad Request' },
        HttpStatus.BAD_REQUEST,
      );
    }

    const newInvitation = await this.invitationService.resendInvitation({
      invitationId,
      invitedByUserId: String(user.userId ?? user.id),
      organizationId: orgId,
    });

    return serializeSingle(request, MemberInvitationSerializer, newInvitation);
  }

  @TenantReadPolicy('selected')
  @Get(':memberId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOne(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('memberId') memberId: string,
  ) {
    const organizationId = resolveTenantReadScope(user).organizationId;

    // Tenant scoping has to live here: RolesGuard only proves the CALLER is an
    // active member of their OWN organization — it never inspects the requested
    // member. Without this filter any authenticated user could read another
    // org's roster, role assignments and brand assignments by id.
    // A missing/invalid org context is fail-closed (404), never an unscoped read.
    if (!isEntityId(memberId) || !isEntityId(organizationId)) {
      return returnNotFound(this.constructorName, memberId);
    }

    const data = await this.membersService.findOne(
      scopedWhere(organizationId, { id: memberId }),
    );
    // 404 (not 403) on a cross-org miss, matching base-crud.controller.ts — the
    // response must not confirm that the id exists in another organization.
    return data
      ? serializeSingle(request, MemberSerializer, data)
      : returnNotFound(this.constructorName, memberId);
  }
}
