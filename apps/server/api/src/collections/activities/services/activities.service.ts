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
import { collapsePostActivities } from '@api/collections/activities/utils/activity-post-groups.util';
import { loadChargeOutputs } from '@api/collections/activities/utils/charge-output.util';
import {
  FAILABLE_GENERATION_KEYS,
  FOLDED_WHERE,
  PLAIN_FAILED_KEYS,
  readableFoldedRows,
  TRANSFORM_PROCESSING_KEYS,
  UNREAD_WHERE,
} from '@api/collections/activities/utils/folded-rows.util';
import { hydrateGenerationActivity } from '@api/collections/activities/utils/generation-activity.util';
import { foldGenerationCharges } from '@api/collections/activities/utils/generation-charge-groups.util';
import { GENERATION_INGREDIENT_SELECT } from '@api/collections/activities/utils/generation-ingredient.select';
import { withoutHiddenYoutubeActivities } from '@api/collections/activities/utils/hidden-youtube-activities.util';
import { ValidationException } from '@api/exceptions/validation.exception';
import {
  lockActivityFolding,
  refoldActivity,
} from '@api/services/activity-recording/activity-folding';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import type { PopulateInput } from '@api/shared/services/base/base-query-normalization.adapter';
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

type ActivityClient = Pick<Prisma.TransactionClient, 'activity'>;

/** Whose rows a write may touch: the organization's, or also the user's own. */
type ActivityAccess =
  | { organizationId: string }
  | { OR: ({ organizationId: string } | { userId: string })[] };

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
    const query = input as { where?: Record<string, unknown> };
    const result = await super.findAll(
      {
        ...query,
        where: await this.withoutRepeatedFailures(query.where ?? {}),
      },
      options,
      enableCache,
    );
    return {
      ...result,
      docs: await this.hydrateGenerationActivities(result.docs),
    };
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
   * Gives each post's row the trail the post went through, its text and
   * account, and its first media. Run it on a listed page before
   * `attachDisplayContext`, under the list's tenant scope.
   */
  async collapsePostActivities(
    activities: ActivityDocument[],
  ): Promise<ActivityDocument[]> {
    return await collapsePostActivities(
      this.prisma,
      await withoutHiddenYoutubeActivities(this.prisma, activities),
    );
  }

  /**
   * Shows on each generation's row what its credit charges add up to, and
   * whether all of them were read. Run it on a listed page before
   * `attachDisplayContext`, under the list's tenant scope. `memberBrandIds` are
   * the only brands a limited member reads; undefined for everyone else.
   */
  async foldGenerationCharges(
    activities: ActivityDocument[],
    memberBrandIds?: readonly string[],
  ): Promise<ActivityDocument[]> {
    return await foldGenerationCharges(this.prisma, activities, memberBrandIds);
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
   * Unread rows in a scope, as the list shows them: the listed rows that are
   * unread themselves or stand for a row that is and that the reader may read.
   */
  async countUnread(
    where: Record<string, unknown>,
    memberBrandIds?: readonly string[],
  ): Promise<number> {
    const isUnread: Prisma.ActivityWhereInput = {
      OR: [
        UNREAD_WHERE,
        {
          foldedRows: {
            some: {
              AND: [
                FOLDED_WHERE,
                UNREAD_WHERE,
                readableFoldedRows(memberBrandIds),
              ],
            },
          },
        },
      ],
    };
    const scoped = this.scopeListWhere(
      await this.withoutRepeatedFailures(where),
    );
    // tenant-scope-ignore: `scoped` is the controller's list scope (brand, organization or owner) run through the BaseService tenant and soft-delete filter, the same where the list reads
    return await this.prisma.activity.count({
      where: { AND: [scoped as Prisma.ActivityWhereInput, isUnread] },
    });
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

  /**
   * The row of a generation that is running or already failed, whether it makes
   * something new, upscales or reframes. The newest one, so a late failure
   * settles on the row that already told the person.
   */
  async findFailableGeneration(
    ingredientId: string,
    organizationId: string | null,
  ): Promise<ActivityDocument | null> {
    // tenant-scope-ignore: filtered by organizationId; null is the self-hosted scope
    const row = await this.prisma.activity.findFirst({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      where: {
        action: { in: FAILABLE_GENERATION_KEYS },
        entityId: ingredientId,
        isDeleted: false,
        organizationId,
      },
    });
    return row && this.normalizeDocument(row);
  }

  /**
   * A failed upscale or reframe used to get a second, plain "failed" row while
   * its own row stayed on processing. Leaves that second row out of a list that
   * already holds the first, so one failure is listed and counted once.
   */
  private async withoutRepeatedFailures(
    where: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const limits = [where.AND ?? []].flat();
    const unfinished = this.scopeListWhere({
      ...where,
      AND: [...limits, { action: { in: TRANSFORM_PROCESSING_KEYS } }],
    });
    // sql-risk-audit: ignore unbounded-read -- Only upscales and reframes that are running or were left unfinished; a take could list one failure twice.
    // tenant-scope-ignore: `unfinished` is the caller's own list scope, run through the BaseService tenant and soft-delete filter
    const rows = await this.prisma.activity.findMany({
      select: { entityId: true },
      where: unfinished as Prisma.ActivityWhereInput,
    });
    const entityIds = rows.flatMap(({ entityId }) => entityId ?? []);
    if (!entityIds.length) return where;
    // Spelled out because a SQL `NOT` would skip rows with a null column.
    return {
      ...where,
      AND: [
        ...limits,
        {
          OR: [
            { action: null },
            { action: { notIn: PLAIN_FAILED_KEYS } },
            { entityId: null },
            { entityId: { notIn: entityIds } },
          ],
        },
      ],
    };
  }

  /** `memberBrandIds` limits which folded rows are marked read with the row. */
  override async patch(
    id: string,
    updateDto: Partial<UpdateActivityDto> | Record<string, unknown>,
    populate: PopulateInput = [],
    memberBrandIds?: readonly string[],
  ): Promise<ActivityDocument> {
    if (!id) throw new ValidationException('Document ID is required');
    if (!updateDto || typeof updateDto !== 'object')
      throw new ValidationException('Update data is required');
    // The write goes by id; resolve the pre-read under the request tenant.
    const tenantOrganizationId = getTenantContext()?.organizationId;
    const existing = await super.findOne(
      tenantOrganizationId ? scopedWhere(tenantOrganizationId, { id }) : { id },
    );
    const mutation = buildActivityMutation(
      updateDto as ActivityMutationInput,
      existing,
    );

    const include = this.populateToInclude(populate) as
      | Prisma.ActivityInclude
      | undefined;

    return await this.prisma.$transaction(async (tx) => {
      if (existing)
        await lockActivityFolding(tx, [existing, { ...existing, ...mutation }]);
      // tenant-scope-ignore: withTenantScope adds the request tenant to the id, as BaseService.patch does; a restore must still reach a deleted row
      const row = await tx.activity.update({
        ...(include ? { include } : {}),
        data: this.normalizeData(mutation) as Prisma.ActivityUpdateInput,
        where: this.withTenantScope({ id }, 'write') as { id: string },
      });
      const updated = this.normalizeDocument(row);
      if (updateDto.isRead === true && existing?.organizationId) {
        const access = { organizationId: existing.organizationId };
        await this.markRowsRead(
          tx,
          access,
          await this.loadUnreadFoldedRows(tx, access, [id], memberBrandIds),
        );
      }
      if (
        existing &&
        (updateDto.isDeleted !== undefined ||
          updated.action !== existing.action ||
          (updated.entityId ?? null) !== (existing.entityId ?? null) ||
          (updated.entityModel ?? null) !== (existing.entityModel ?? null))
      ) {
        await refoldActivity(tx, existing, updated);
      }
      return updated;
    });
  }

  /**
   * The rows a listed row stands for have no row of their own to open. `access`
   * is the proof the listed rows passed, which each folded row must pass too.
   * A limited member leaves the ones they cannot read as they are.
   */
  private async loadUnreadFoldedRows(
    tx: ActivityClient,
    access: ActivityAccess,
    ids: string[],
    memberBrandIds?: readonly string[],
  ): Promise<Pick<ActivityDocument, 'data' | 'id'>[]> {
    // sql-risk-audit: ignore unbounded-read -- Only the rows folded into the given ones: a generation's charges or a post's events. A take could leave one unread that nobody can open.
    // tenant-scope-ignore: `access` is the caller's owner-or-organization proof, applied to every folded row
    return await tx.activity.findMany({
      select: { data: true, id: true },
      where: {
        AND: [
          FOLDED_WHERE,
          UNREAD_WHERE,
          access,
          readableFoldedRows(memberBrandIds),
        ],
        foldedIntoId: { in: ids },
        isDeleted: false,
      },
    });
  }

  private async markRowsRead(
    tx: ActivityClient,
    access: ActivityAccess,
    rows: Pick<ActivityDocument, 'data' | 'id'>[],
  ): Promise<void> {
    for (const row of rows) {
      // tenant-scope-ignore: `access` is the caller's owner-or-organization proof, repeated on the write
      await tx.activity.update({
        data: { data: this.withReadState(row.data, true) },
        where: { ...access, id: row.id, isDeleted: false },
      });
    }
  }

  /** The stored `data` with the read state set and every other key kept. */
  private withReadState(data: unknown, isRead: boolean): Prisma.InputJsonValue {
    const currentData = this.isRecordObject(data) ? data : {};
    return { ...currentData, isRead } as Prisma.InputJsonObject;
  }

  /**
   * Scoped bulk update for a caller-supplied id list.
   *
   * Replaces the previous per-id `findOne` + `patch` loop (2N sequential
   * round-trips). Permission partitioning now costs a single `findMany`
   * scoped to owner-or-same-organization. The writes and the regrouping they
   * cause share one transaction: one `updateMany` for a flag-only change, or an
   * update per row when `isRead` has to be merged into each row's `data` JSON
   * without clobbering the sibling keys `bulkPatch` destroys.
   *
   * Marking a row read also marks the rows folded into it that the caller may
   * read. They are extra
   * writes, so the result still reports only the supplied ids.
   */
  async bulkUpdateScoped(params: {
    ids: string[];
    isDeleted?: boolean;
    isRead?: boolean;
    /** The only brands a limited member reads; undefined for everyone else. */
    memberBrandIds?: readonly string[];
    organizationId: string;
    userId: string;
  }): Promise<{ failed: string[]; updated: string[] }> {
    const { ids, isDeleted, isRead, memberBrandIds, organizationId, userId } =
      params;

    if (!ids || ids.length === 0) {
      return { failed: [], updated: [] };
    }

    const uniqueIds = [...new Set(ids)];
    const access = { OR: [{ userId }, { organizationId }] };

    // tenant-scope-ignore: each row passes the caller's owner-or-organization proof; a user's own row can sit in another organization
    const permitted = await this.prisma.activity.findMany({
      select: {
        action: true,
        data: true,
        entityId: true,
        entityModel: true,
        id: true,
        organizationId: true,
      },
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

    if (
      writeIds.length > 0 &&
      (isRead !== undefined || isDeleted !== undefined)
    ) {
      await this.prisma.$transaction(
        async (tx) => {
          const refold = await lockActivityFolding(
            tx,
            writeIds.flatMap((id) => permittedById.get(id) ?? []),
          );
          if (isRead === undefined) {
            // The scope predicate is repeated on the write, not just the read:
            // it closes the window between the two queries and keeps the tenant
            // guard visible at the mutation site.
            // tenant-scope-ignore: write predicate carries the same owner-or-organization OR proof as the partition read above
            await tx.activity.updateMany({
              data: { isDeleted },
              where: {
                id: { in: writeIds },
                isDeleted: false,
                OR: [{ userId }, { organizationId }],
              },
            });
          } else {
            const foldedRows = isRead
              ? await this.loadUnreadFoldedRows(
                  tx,
                  access,
                  writeIds,
                  memberBrandIds,
                )
              : [];
            for (const id of writeIds) {
              // tenant-scope-ignore: write predicate carries the same owner-or-organization OR proof as the partition read above
              await tx.activity.update({
                data: {
                  data: this.withReadState(permittedById.get(id)?.data, isRead),
                  ...(isDeleted === undefined ? {} : { isDeleted }),
                },
                // Same owner-or-organization predicate as the partition read,
                // so the write stays tenant-scoped by `organizationId`.
                where: {
                  id,
                  isDeleted: false,
                  OR: [{ userId }, { organizationId }],
                },
              });
            }
            await this.markRowsRead(
              tx,
              access,
              foldedRows.filter(({ id }) => !permittedById.has(id)),
            );
          }
          // A deleted row stands for nothing: its folded rows need another, or none.
          if (isDeleted !== undefined) await refold();
        },
        // One request can name 100 rows, each with rows of its own to regroup.
        { maxWait: 5000, timeout: 30_000 },
      );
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
