import { CreateActivityDto } from '@api/collections/activities/dto/create-activity.dto';
import { UpdateActivityDto } from '@api/collections/activities/dto/update-activity.dto';
import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import {
  activityUserKey,
  loadActivityNames,
  loadBreakoutPreviews,
} from '@api/collections/activities/utils/activity-display-context.util';
import {
  type ActivityMutationInput,
  buildActivityMutation,
  normalizeActivityDocument,
} from '@api/collections/activities/utils/activity-document.util';
import {
  countHiddenUnread,
  loadHiddenActivityIds,
} from '@api/collections/activities/utils/activity-hidden-rows.util';
import { collapsePostActivities } from '@api/collections/activities/utils/activity-post-groups.util';
import { loadChargeOutputs } from '@api/collections/activities/utils/charge-output.util';
import { hydrateGenerationActivity } from '@api/collections/activities/utils/generation-activity.util';
import {
  foldGenerationCharges,
  loadUnreadFoldedChargeIds,
} from '@api/collections/activities/utils/generation-charge-groups.util';
import { GENERATION_INGREDIENT_SELECT } from '@api/collections/activities/utils/generation-ingredient.select';
import { normalizeActionOrigin, withActionOriginMetadata } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import {
  ActivityKey,
  isMediaGenerationKey,
  parseActivityKey,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import type { AggregationOptions } from '@libs/interfaces/query.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { getTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * PostgreSQL takes 32,767 parameters per statement. Hidden rows past this many
 * stay in the page query, where the folds still drop them.
 */
const MAX_EXCLUDED_IDS = 30_000;

/**
 * Reads and read-state edits for activities. Recording an activity (create,
 * or a key transition) goes through `ActivityRecorderService` (#5197), which
 * also raises the alert the policy map assigns to the key.
 */
@Traced()
@Injectable()
export class ActivitiesService extends BaseService<
  ActivityDocument,
  CreateActivityDto,
  UpdateActivityDto,
  Prisma.ActivityWhereInput
> {
  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
  ) {
    super(prisma, 'activity', logger);
  }

  private isRecordObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  protected override normalizeDocument(document: unknown): ActivityDocument {
    return normalizeActivityDocument(
      super.normalizeDocument(document) as ActivityDocument,
    );
  }

  override async findAll(
    input: unknown,
    options: AggregationOptions,
    enableCache = true,
  ): Promise<AggregatePaginateResult<ActivityDocument>> {
    const result = await super.findAll(input, options, enableCache);
    return {
      ...result,
      docs: await this.hydrateGenerationActivities(result.docs),
    };
  }

  /**
   * A list page without the rows the folds drop, so the page is full and the
   * totals count what the reader sees. Pass its rows to
   * `collapsePostActivities` and `foldGenerationCharges` with the same filter.
   */
  async findVisible(
    aggregate: { orderBy?: unknown; where: Record<string, unknown> },
    options: AggregationOptions,
  ): Promise<AggregatePaginateResult<ActivityDocument>> {
    const hiddenIds = await loadHiddenActivityIds(
      this.prisma,
      this.scopeListWhere(aggregate.where),
    );
    if (!hiddenIds.length) return await this.findAll(aggregate, options);
    const result = await this.findAll(
      {
        ...aggregate,
        where: {
          ...aggregate.where,
          id: { notIn: hiddenIds.slice(0, MAX_EXCLUDED_IDS) },
        },
      },
      options,
    );
    const remaining = Math.max(0, hiddenIds.length - MAX_EXCLUDED_IDS);
    return options.pagination === false || !remaining
      ? result
      : { ...result, totalDocs: Math.max(0, result.totalDocs - remaining) };
  }

  /** The list's where, through the tenant and soft-delete filter it reads with. */
  private scopeListWhere(
    where: Record<string, unknown>,
  ): Record<string, unknown> {
    const scoped = this.withSoftDeleteFilter(this.normalizeWhere(where), where);
    this.auditUnknownFilterFields(scoped);
    return scoped;
  }

  /**
   * Folds each post's lifecycle events into one row, with the trail the post
   * went through, its text and account, and its first media. Run it on a
   * listed page before `attachDisplayContext`, under the list's tenant scope.
   */
  async collapsePostActivities(
    activities: ActivityDocument[],
    listWhere?: Record<string, unknown>,
  ): Promise<ActivityDocument[]> {
    return await collapsePostActivities(this.prisma, activities, listWhere);
  }

  /**
   * Folds each generation's credit charges into the generation's own row, which
   * then shows what it cost. Run it on a listed page before
   * `attachDisplayContext`, under the list's tenant scope.
   */
  async foldGenerationCharges(
    activities: ActivityDocument[],
    listWhere?: Record<string, unknown>,
  ): Promise<ActivityDocument[]> {
    return await foldGenerationCharges(this.prisma, activities, listWhere);
  }

  /**
   * Attaches the names an activity row needs so the UI never prints an id:
   * `organizationLabel`, `brandLabel`, `userLabel`, and for a breakout offer
   * the `preview` of the post itself. A credit charge for media gets the
   * `ingredient` it paid for and a `chargeOutputState`. Each is a read by id
   * for the whole page. Callers run it under the same tenant context as the list, so a
   * member only ever resolves names inside their own scope.
   */
  async attachDisplayContext(
    activities: ActivityDocument[],
  ): Promise<ActivityDocument[]> {
    if (!activities.length) return activities;
    const [names, previews, chargeOutputs] = await Promise.all([
      loadActivityNames(this.prisma, activities),
      loadBreakoutPreviews(this.prisma, activities),
      loadChargeOutputs(this.prisma, activities),
    ]);
    return activities.map((activity) => {
      const organizationLabel = activity.organizationId
        ? names.organizations.get(activity.organizationId)
        : undefined;
      const brandLabel = activity.brandId
        ? names.brands.get(activity.brandId)
        : undefined;
      const userLabel =
        activity.userId && activity.organizationId
          ? names.users.get(
              activityUserKey(activity.organizationId, activity.userId),
            )
          : undefined;
      const preview = previews.get(activity.id);
      const chargeOutput = chargeOutputs.get(activity.id);
      return {
        ...activity,
        ...(organizationLabel ? { organizationLabel } : {}),
        ...(brandLabel ? { brandLabel } : {}),
        ...(userLabel ? { userLabel } : {}),
        ...(preview ? { preview } : {}),
        ...(chargeOutput ? { chargeOutputState: chargeOutput.state } : {}),
        ...(chargeOutput?.ingredient
          ? { ingredient: chargeOutput.ingredient }
          : {}),
      };
    });
  }

  /**
   * Unread rows in a scope, as the list shows them: everything the scope lists
   * minus the rows marked read, then corrected for the rows the list folds
   * away. `isRead` lives in the `data` JSON and is absent on a never-opened
   * row, so the read rows are the ones that can be matched directly.
   */
  async countUnread(where: Record<string, unknown>): Promise<number> {
    const countRows = (filter: Record<string, unknown>): Promise<number> => {
      const scoped = this.scopeListWhere(filter);
      // tenant-scope-ignore: `scoped` is the controller's list scope (brand, organization or owner) run through the BaseService tenant and soft-delete filter, the same where the list reads
      return this.prisma.activity.count({
        where: scoped as Prisma.ActivityWhereInput,
      });
    };
    const [all, read, hidden] = await Promise.all([
      countRows(where),
      countRows({ ...where, data: { equals: true, path: ['isRead'] } }),
      countHiddenUnread(this.prisma, this.scopeListWhere(where)),
    ]);
    return Math.max(0, all - read - hidden);
  }

  async hydrateGenerationActivities(
    activities: ActivityDocument[],
  ): Promise<ActivityDocument[]> {
    const candidates = activities.filter(
      (activity): activity is ActivityDocument & { entityId: string } =>
        Boolean(activity.entityId) && isMediaGenerationKey(activity.key ?? ''),
    );
    if (!candidates.length) return activities;
    const idsByOrganization = new Map<string | null, Set<string>>();
    for (const activity of candidates) {
      const organizationId = activity.organizationId ?? null;
      const ids = idsByOrganization.get(organizationId) ?? new Set<string>();
      ids.add(activity.entityId);
      idsByOrganization.set(organizationId, ids);
    }
    // One batch per organization, including the self-hosted null scope.
    const ingredients = (
      await Promise.all(
        [...idsByOrganization].map(([organizationId, ids]) =>
          this.prisma.ingredient.findMany({
            select: GENERATION_INGREDIENT_SELECT,
            where: {
              organizationId,
              isDeleted: false,
              id: { in: [...ids] },
            },
          }),
        ),
      )
    ).flat();
    const byId = new Map(
      ingredients.map((ingredient) => [ingredient.id, ingredient]),
    );
    return activities.map((activity) => {
      const ingredient = activity.entityId
        ? byId.get(activity.entityId)
        : undefined;
      return ingredient &&
        ingredient.organizationId === (activity.organizationId ?? null)
        ? hydrateGenerationActivity(activity, ingredient)
        : activity;
    });
  }

  findGenerationActivity(
    keys: string[],
    ingredientId: string,
    userId: string,
    organizationId?: string,
  ): Promise<ActivityDocument | null> {
    const operation = parseActivityKey(keys[0] ?? '');
    const lifecycleKeys = Object.values(ActivityKey).filter((key) => {
      const parsed = parseActivityKey(key);
      return (
        parsed.subject === operation.subject &&
        parsed.operation === operation.operation
      );
    });
    return super.findOne({
      action: { in: [...new Set([...keys, ...lifecycleKeys])] },
      OR: [
        { entityId: ingredientId },
        { entityId: null, data: { path: ['value'], equals: ingredientId } },
        {
          entityId: null,
          data: {
            path: ['value'],
            string_contains: `"ingredientId":"${ingredientId}"`,
          },
        },
      ],
      entityModel: 'Ingredient',
      isDeleted: false,
      organizationId: organizationId ?? null,
      userId,
    });
  }

  findByActionValue(
    action: string,
    value: string,
    userId: string,
    organizationId?: string,
  ): Promise<ActivityDocument | null> {
    return super.findOne({
      action,
      data: {
        path: ['value'],
        string_contains: value,
      },
      userId,
      ...(organizationId ? { isDeleted: false, organizationId } : {}),
    });
  }

  override async patch(
    id: string,
    updateDto: Partial<UpdateActivityDto> | Record<string, unknown>,
  ): Promise<ActivityDocument> {
    // The base `patch` writes by id; resolve the pre-read under the request tenant.
    const tenantOrganizationId = getTenantContext()?.organizationId;
    const existing = await super.findOne(
      tenantOrganizationId ? scopedWhere(tenantOrganizationId, { id }) : { id },
    );
    const mutation = buildActivityMutation(
      updateDto as ActivityMutationInput,
      existing,
    );

    const updated = await super.patch(id, { ...mutation });
    if (updateDto.isRead === true && existing?.organizationId) {
      await this.markFoldedChargesRead(id, existing.organizationId);
    }
    return updated;
  }

  /** The charges behind a generation's row have no row of their own to open. */
  private async markFoldedChargesRead(
    id: string,
    organizationId: string,
  ): Promise<void> {
    const chargeRowIds = await loadUnreadFoldedChargeIds(
      this.prisma,
      organizationId,
      [id],
    );
    if (!chargeRowIds.length) return;
    const rows = await this.prisma.activity.findMany({
      select: { data: true, id: true },
      take: chargeRowIds.length,
      where: scopedWhere(organizationId, { id: { in: chargeRowIds } }),
    });
    await this.prisma.$transaction(
      rows.map((row) =>
        this.prisma.activity.update({
          data: { data: this.withReadState(row.data, true) },
          where: scopedWhere(organizationId, { id: row.id }),
        }),
      ),
    );
  }

  /** The stored `data` with the read state set and every other key kept. */
  private withReadState(data: unknown, isRead: boolean): Prisma.InputJsonValue {
    const currentData = this.isRecordObject(data) ? data : {};
    return withActionOriginMetadata(
      { ...currentData, isRead },
      {
        ...(typeof currentData.actorUserId === 'string'
          ? { actorUserId: currentData.actorUserId }
          : {}),
        ...(typeof currentData.apiKeyId === 'string'
          ? { apiKeyId: currentData.apiKeyId }
          : {}),
        origin: normalizeActionOrigin(currentData.origin),
      },
    ) as Prisma.InputJsonValue;
  }

  /**
   * Scoped bulk update for a caller-supplied id list.
   *
   * Replaces the previous per-id `findOne` + `patch` loop (2N sequential
   * round-trips). Permission partitioning now costs a single `findMany`
   * scoped to owner-or-same-organization, and the writes collapse to either
   * one `updateMany` (flag-only change) or one batched `$transaction` (when
   * `isRead` has to be merged into each row's `data` JSON without clobbering
   * the sibling keys `bulkPatch` destroys).
   *
   * Marking a generation read also marks the charges folded into its row. They
   * are extra writes, so the result still reports only the supplied ids.
   */
  async bulkUpdateScoped(params: {
    ids: string[];
    isDeleted?: boolean;
    isRead?: boolean;
    organizationId: string;
    userId: string;
  }): Promise<{ failed: string[]; updated: string[] }> {
    const { ids, isDeleted, isRead, organizationId, userId } = params;

    if (!ids || ids.length === 0) {
      return { failed: [], updated: [] };
    }

    const uniqueIds = [...new Set(ids)];

    const permitted = await this.prisma.activity.findMany({
      select: { data: true, id: true },
      where: {
        id: { in: uniqueIds },
        isDeleted: false,
        OR: [{ userId }, { organizationId }],
      },
    });

    const permittedById = new Map(permitted.map((row) => [row.id, row]));

    const updated: string[] = [];
    const failed: string[] = [];
    for (const id of ids) {
      if (permittedById.has(id)) {
        updated.push(id);
      } else {
        failed.push(id);
      }
    }

    const writeIds = uniqueIds.filter((id) => permittedById.has(id));

    if (writeIds.length > 0) {
      if (isRead === undefined) {
        if (isDeleted !== undefined) {
          // The scope predicate is repeated on the write, not just the read:
          // it closes the window between the two queries and keeps the tenant
          // guard visible at the mutation site.
          await this.prisma.activity.updateMany({
            data: { isDeleted },
            where: {
              id: { in: writeIds },
              isDeleted: false,
              OR: [{ userId }, { organizationId }],
            },
          });
        }
      } else {
        const chargeRowIds = isRead
          ? await loadUnreadFoldedChargeIds(
              this.prisma,
              organizationId,
              writeIds,
            )
          : [];
        const chargeRows = chargeRowIds.length
          ? await this.prisma.activity.findMany({
              select: { data: true, id: true },
              take: chargeRowIds.length,
              where: scopedWhere(organizationId, {
                id: {
                  in: chargeRowIds.filter((id) => !permittedById.has(id)),
                },
              }),
            })
          : [];
        await this.prisma.$transaction([
          ...writeIds.map((id) => {
            // tenant-scope-ignore: write predicate carries the same owner-or-organization OR proof as the partition read above
            return this.prisma.activity.update({
              data: {
                data: this.withReadState(permittedById.get(id)?.data, isRead),
                ...(isDeleted === undefined ? {} : { isDeleted }),
              },
              // Same owner-or-organization predicate as the partition read, so
              // the write stays tenant-scoped by `organizationId`.
              where: {
                id,
                isDeleted: false,
                OR: [{ userId }, { organizationId }],
              },
            });
          }),
          ...chargeRows.map((row) =>
            this.prisma.activity.update({
              data: { data: this.withReadState(row.data, isRead) },
              where: scopedWhere(organizationId, { id: row.id }),
            }),
          ),
        ]);
      }
    }

    this.logger.debug('Scoped bulk activity update completed', {
      failed: failed.length,
      requested: ids.length,
      updated: updated.length,
    });

    return { failed, updated };
  }

  async bulkPatch(
    filter: Record<string, unknown>,
    updateDto: Partial<UpdateActivityDto>,
  ): Promise<{ modifiedCount: number; matchedCount: number }> {
    try {
      if (!updateDto || typeof updateDto !== 'object') {
        throw new Error('Update data is required');
      }

      const { filter: _filterField, ...updateData } = updateDto;

      this.logger.debug('Bulk patching activities', { filter, updateData });

      const result = await this.delegate.updateMany({
        where: filter,
        data:
          updateData.isRead === undefined
            ? updateData
            : {
                data: {
                  isRead: updateData.isRead,
                },
                isDeleted: updateData.isDeleted,
              },
      });

      this.logger.debug('Bulk patch completed', {
        count: result.count,
      });

      return {
        matchedCount: result.count,
        modifiedCount: result.count,
      };
    } catch (error: unknown) {
      this.logger.error('Failed to bulk patch activities', {
        error,
        filter,
        updateDto,
      });

      throw error;
    }
  }

  /**
   * Build the default Prisma query fragment for activity entity relations.
   */
  static buildEntityLookup(): Record<string, unknown> {
    return { where: {} };
  }
}
