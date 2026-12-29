import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ActivitiesQueryDto } from '@api/collections/activities/dto/activities-query.dto';
import { BulkUpdateActivitiesDto } from '@api/collections/activities/dto/bulk-update-activities.dto';
import { UpdateActivityDto } from '@api/collections/activities/dto/update-activity.dto';
import { type ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import { ActivitiesService } from '@api/collections/activities/services/activities.service';
import {
  readableFoldedRows,
  standaloneRows,
} from '@api/collections/activities/utils/folded-rows.util';
import { resolveKnowledgeActor } from '@api/collections/contexts/utils/knowledge-actor.util';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  returnNotFound,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { buildSearchWhere } from '@api/helpers/utils/search-where/search-where.util';
import { handleQuerySort } from '@api/helpers/utils/sort/sort.util';
import { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { ActivityKey, ApiKeyScope } from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
  SortObject,
} from '@genfeedai/contracts/interfaces';
import { ActivitySerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

@WithoutBrandLimit('activity-feed')
@AutoSwagger()
@Controller('activities')
@UseGuards(RolesGuard)
export class ActivitiesController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    private readonly activitiesService: ActivitiesService,
    private readonly brandAccess: BrandAccessService,
  ) {}

  /** The list's tenant boundary, shared by the page and the unread count. */
  private async buildListScope(
    request: Request,
    query: ActivitiesQueryDto,
    user: User,
  ): Promise<{
    aggregate: { where: Record<string, unknown>; orderBy: SortObject };
    isCrossTenantList: boolean;
    isSuperAdmin: boolean;
    /** The only brands a limited member reads; undefined for everyone else. */
    memberBrandIds?: readonly string[];
  }> {
    const isDeleted = QueryDefaultsUtil.getIsDeletedDefault(query.isDeleted);
    const where: Record<string, unknown> = { isDeleted };
    const isSuperAdmin = getIsSuperAdmin(user, request);
    const hasExplicitTenantFilter = Boolean(
      query.brandId || query.organizationId,
    );

    if (hasExplicitTenantFilter) {
      const scope = CollectionFilterUtil.resolveAuthorizedTenantQuery(
        query,
        user,
        isSuperAdmin,
      );
      if (scope.brandId) {
        where.brandId = scope.brandId;
      }
      // Always keep a tenant boundary for non-superadmin explicit filters.
      if (scope.organizationId) {
        where.organizationId = scope.organizationId;
      } else if (!isSuperAdmin && (user.userId ?? user.id)) {
        where.userId = user.userId ?? user.id;
      }
    } else if (!isSuperAdmin) {
      // Default member scope: active brand, else org ownership OR.
      if (user.brandId) {
        where.brandId = user.brandId;
      } else if (user.organizationId) {
        where.organizationId = user.organizationId;
      } else {
        where.userId = user.userId ?? user.id;
      }
    }

    const organizationId =
      where.organizationId ?? (!isSuperAdmin ? user.organizationId : undefined);
    // A member limited to some brands sees only those brands' activity. An
    // owner, an admin and an operator are not limited (`undefined`).
    const accessibleBrandIds =
      organizationId && !isSuperAdmin
        ? await this.loadMemberBrandIds(user)
        : undefined;

    // The brands whose own rows the list returns; undefined for all of them.
    let brandIds =
      typeof where.brandId === 'string' ? [where.brandId] : undefined;
    if (accessibleBrandIds) {
      // A limited member reads only the brands they can access. Activity that
      // belongs to no brand (the credit ledger, organization events) is not
      // theirs to read, and a brand they cannot access returns nothing.
      const requestedBrandId = where.brandId;
      brandIds = requestedBrandId
        ? accessibleBrandIds.filter((id) => id === requestedBrandId)
        : accessibleBrandIds;
      where.brandId = { in: brandIds };
    } else if (where.brandId && organizationId) {
      where.organizationId = organizationId;
      where.OR = [
        { brandId: where.brandId },
        { brandId: null, entityModel: 'CreditTransaction' },
      ];
      delete where.brandId;
    }

    // An operator can narrow any list to one user, across organizations. A
    // member's list is already bounded to their own scope and ignores it.
    if (isSuperAdmin && query.userId) {
      where.userId = query.userId;
    }

    if (query.activeOnly) {
      where.action = {
        in: Object.values(ActivityKey).filter(
          (key) =>
            key.endsWith('-processing') ||
            key === ActivityKey.MODELS_TRAINING_CREATED,
        ),
      };
    }

    const search = buildSearchWhere(query.search, {
      columns: ['action', 'entityModel', 'entityId'],
    });
    where.AND = [
      standaloneRows({
        brandIds,
        isDeleted,
        userId: typeof where.userId === 'string' ? where.userId : undefined,
      }),
      // A folded row is found through the row that stands for it.
      ...(search.AND
        ? [
            {
              OR: [
                search,
                {
                  foldedRows: {
                    some: {
                      AND: [search, readableFoldedRows(accessibleBrandIds)],
                      isDeleted,
                    },
                  },
                },
              ],
            },
          ]
        : []),
    ];

    // A superadmin list that is not pinned to the active organization (no
    // filter, a brand-only filter, or another organization) is cross-tenant.
    const isCrossTenantList =
      isSuperAdmin &&
      Boolean(user.organizationId) &&
      where.organizationId !== user.organizationId;

    return {
      aggregate: {
        orderBy: query.sort
          ? handleQuerySort(query.sort)
          : ({ createdAt: -1, key: 1 } as SortObject),
        where,
      },
      isCrossTenantList,
      isSuperAdmin,
      memberBrandIds: accessibleBrandIds,
    };
  }

  /**
   * Runs a read in the list's tenant scope. Only a superadmin list that spans
   * organizations needs the cross-tenant hatch; every other read stays scoped.
   */
  private async runInListScope<T>(
    isCrossTenantList: boolean,
    run: () => Promise<T>,
  ): Promise<T> {
    return isCrossTenantList ? await crossOrgUnsafe(run) : await run();
  }

  /** The only brands a limited member reads; undefined for an owner or admin. */
  private async loadMemberBrandIds(user: User): Promise<string[] | undefined> {
    return (await this.brandAccess.resolve(resolveKnowledgeActor(user)))
      .brandIds;
  }

  /** The same limit on a read-state change, which can reach folded rows. */
  private async loadWriterBrandIds(
    request: Request,
    user: User,
  ): Promise<readonly string[] | undefined> {
    return user.organizationId && !getIsSuperAdmin(user, request)
      ? await this.loadMemberBrandIds(user)
      : undefined;
  }

  @Get()
  @ApiKeyReadAccess()
  // Members list activities scoped by brand/org (preferred over nested duals).
  // Superadmins without filters still see all non-deleted activities.
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findAll(
    @Req() request: Request,
    @Query() query: ActivitiesQueryDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiCollectionResponse> {
    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };
    const { aggregate, isCrossTenantList, memberBrandIds } =
      await this.buildListScope(request, query, user);
    const load = async (): Promise<
      AggregatePaginateResult<ActivityDocument>
    > => {
      const page = await this.activitiesService.findAll(aggregate, options);
      page.docs = await this.activitiesService.attachDisplayContext(
        await this.activitiesService.foldGenerationCharges(
          await this.activitiesService.collapsePostActivities(page.docs),
          memberBrandIds,
        ),
      );
      return page;
    };
    const data = await this.runInListScope(isCrossTenantList, load);
    return serializeCollection(request, ActivitySerializer, data);
  }

  /**
   * How many activities in the same scope as the list are still unread, for
   * the dot on the Activity menu item.
   */
  @Get('unread-count')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: false })
  async unreadCount(
    @Req() request: Request,
    @Query() query: ActivitiesQueryDto,
    @CurrentUser() user: User,
  ): Promise<{ unreadCount: number }> {
    const { aggregate, isCrossTenantList, memberBrandIds } =
      await this.buildListScope(request, query, user);
    return {
      unreadCount: await this.runInListScope(
        isCrossTenantList,
        async () =>
          await this.activitiesService.countUnread(
            aggregate.where,
            memberBrandIds,
          ),
      ),
    };
  }

  @Patch(':activityId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async update(
    @Req() request: Request,
    @Param('activityId') activityId: string,
    @Body() updateActivityDto: UpdateActivityDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    const activity = await this.activitiesService.findOne({
      id: activityId,
      OR: [
        { userId: user.userId ?? user.id },
        { organizationId: user.organizationId },
      ],
    });

    if (!activity) {
      return returnNotFound(this.constructorName, activityId);
    }

    const data: ActivityDocument = await this.activitiesService.patch(
      activityId,
      updateActivityDto,
      [],
      updateActivityDto.isRead
        ? await this.loadWriterBrandIds(request, user)
        : undefined,
    );
    return serializeSingle(request, ActivitySerializer, data);
  }

  @Patch()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async bulkUpdate(
    @Req() request: Request,
    @Body() bulkUpdateDto: BulkUpdateActivitiesDto,
    @CurrentUser() user: User,
  ): Promise<{ updated: string[]; failed: string[]; message: string }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const { ids, isRead, isDeleted } = bulkUpdateDto;

    // Single scoped partition query + a single batched write, regardless of
    // how many ids the caller supplies. Ids the caller may not touch (missing,
    // already soft-deleted, or owned by another user AND another organization)
    // come back in `failed`, matching the previous per-id permission check.
    const { failed, updated } = await this.activitiesService.bulkUpdateScoped({
      ids,
      ...(typeof isDeleted === 'boolean' ? { isDeleted } : {}),
      ...(typeof isRead === 'boolean' ? { isRead } : {}),
      memberBrandIds: isRead
        ? await this.loadWriterBrandIds(request, user)
        : undefined,
      organizationId: user.organizationId.toString(),
      userId: (user.userId ?? user.id).toString(),
    });

    if (failed.length > 0) {
      this.loggerService.warn(`${url} skipped inaccessible activities`, {
        count: failed.length,
        orgId: user.organizationId,
        userId: user.userId ?? user.id,
      });
    }

    const totalRequested = ids.length;
    const totalUpdated = updated.length;
    const totalFailed = failed.length;

    this.loggerService.log(`${url} completed`, {
      failed: totalFailed,
      totalRequested,
      updated: totalUpdated,
    });

    return {
      failed,
      message: `Updated ${totalUpdated} of ${totalRequested} activities`,
      updated,
    };
  }
}
