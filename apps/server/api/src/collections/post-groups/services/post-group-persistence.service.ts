import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type {
  CreateAttachmentPostsParams,
  CreatePostGroupParams,
  LongFormDeliverySource,
  ReleaseGroupListQuery,
  ReleaseGroupListResult,
  ReleaseListPageRow,
  SchedulerCredential,
  SchedulerPostAnalytics,
  SchedulerPostGroup,
  SchedulerPostTarget,
  SchedulerTx,
} from '@api/collections/post-groups/services/post-group.types';
import {
  buildAttachmentPostData,
  planAttachmentPosts,
} from '@api/collections/post-groups/services/post-group-attachment-posts.util';
import { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import { PostGroupReadinessService } from '@api/collections/post-groups/services/post-group-readiness.service';
import {
  buildReleaseListCountSql,
  buildReleaseListPageSql,
} from '@api/collections/post-groups/services/post-group-release-list.query';
import { toSyntheticReleaseGroup } from '@api/collections/post-groups/services/post-group-release-projection.util';
import { assertReleaseScheduleUnlocked } from '@api/collections/post-groups/services/post-group-schedule-lock.util';
import {
  SCHEDULER_POST_GROUP_SELECT,
  SCHEDULER_POST_TARGET_SELECT,
} from '@api/collections/post-groups/services/post-group-scheduler-select.constant';
import {
  retireSourceDraft,
  withSavedFollowUps,
} from '@api/collections/post-groups/services/post-group-source-draft.util';
import { admitAgentPost } from '@api/collections/posts/services/agent-post-limit.util';
import {
  mediaKindForIngredientCategory,
  postCategoryForIngredientCategories,
} from '@api/collections/posts/services/channel-target-schedule-validation.util';
import {
  attachableMediaWhere,
  flattenPostIngredients,
  orderedPostIngredientLinks,
} from '@api/collections/posts/services/post-ingredient-links.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { buildPaginatedResult } from '@api/helpers/utils/paginated-result/paginated-result.util';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  PostCategory,
  PostEntityModel,
  ReleaseStatus,
} from '@genfeedai/contracts';
import type { ChannelTargetValidationResult } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import type { ChannelTargetInput } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import {
  normalizeChannelTargetSettings,
  resolveQuoteTweetId,
} from '@genfeedai/contracts/api-types/contracts/x-quote-post.contract';
import type {
  IPublishingProviderReadiness,
  IReleaseGroup,
} from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

type ReleasePageEntry = Pick<ReleaseListPageRow, 'id' | 'isSynthetic'>;

type ReleaseProjectionRecord = {
  group: SchedulerPostGroup;
  targets: SchedulerPostTarget[];
};

const DEFAULT_RELEASE_LIST_PAGE_SIZE = 20;

type CreatePostGroupTargetsContext = {
  brandId: string;
  credentials: ReadonlyMap<string, SchedulerCredential>;
  group: SchedulerPostGroup;
  readinessByCredential: ReadonlyMap<string, IPublishingProviderReadiness>;
  validations: readonly ChannelTargetValidationResult[];
};

type SchedulerPostTargetRow = Omit<
  SchedulerPostTarget,
  'credentialId' | 'platform'
> & {
  credentialId: string | null;
  platform: string | null;
};

function isSchedulerPostTarget(
  target: SchedulerPostTargetRow,
): target is SchedulerPostTarget {
  return Boolean(target.credentialId?.trim() && target.platform?.trim());
}

/** Delivery history shown in the article and newsletter editors. */
const SOURCE_RELEASE_LIMIT = 20;

/** Releases read for one idempotency key prefix: a card and its retries. */
const KEY_PREFIX_RELEASE_LIMIT = 20;

@Traced()
@Injectable()
export class PostGroupPersistenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly contractService: PostGroupContractService,
    private readonly readinessService: PostGroupReadinessService,
  ) {}

  async createPostGroup(
    tx: SchedulerTx,
    request: CreatePostGroupParams,
  ): Promise<IReleaseGroup> {
    let params = {
      ...request,
      input: await this.withMediaKinds(
        tx,
        request.organizationId,
        request.input,
      ),
    };
    const credentials = await this.resolveCredentials(
      tx,
      params.organizationId,
      params.input.targets,
    );
    const brandId = await this.resolveBrandId(
      tx,
      params.organizationId,
      params.input.brandId,
      credentials,
    );
    if (params.input.campaignId) {
      await this.assertCampaignScope(
        tx,
        params.organizationId,
        params.input.campaignId,
        brandId,
      );
    }
    const isDraft = params.status === ReleaseStatus.DRAFT;
    const readinessByCredential =
      await this.readinessService.resolveForCredentials(
        tx,
        params.organizationId,
        params.input.targets.map((target) => target.credentialId),
      );
    const validations = params.input.targets.map((target) => {
      const validation = this.contractService.validateTarget(
        params.input,
        target,
        isDraft ? 'draft' : 'scheduled',
      );
      if (!validation.valid && !isDraft) {
        throw this.contractService.invalidTargetException(target, validation);
      }
      if (!isDraft) {
        this.readinessService.assertSchedulable(
          target,
          readinessByCredential.get(target.credentialId),
        );
      }
      return validation;
    });
    if (params.input.draftPostId) {
      const saved = await retireSourceDraft(
        tx,
        params.organizationId,
        brandId,
        params.input.draftPostId,
      );
      params = { ...params, input: withSavedFollowUps(params.input, saved) };
    }
    const transition = this.contractService.buildTransition(
      null,
      params.status,
      params.userId,
    );
    const group = (await tx.postGroup.create({
      data: {
        attachments: this.contractService.toJson(
          params.input.attachments ?? [],
        ),
        baseContent: params.input.baseContent,
        brandId,
        campaignId: params.input.campaignId ?? null,
        idempotencyKey: params.input.idempotencyKey ?? null,
        media: this.contractService.toJson(params.input.media ?? []),
        organizationId: params.organizationId,
        ownerId: params.userId,
        postingSetId: params.input.postingSetId ?? null,
        rssFeedItemId: params.input.rssFeedItemId ?? null,
        rssSourceId: params.input.rssSourceId ?? null,
        recurrence: params.input.recurrence
          ? this.contractService.toJson(params.input.recurrence)
          : Prisma.JsonNull,
        scheduledAt: params.scheduledAt,
        status: params.status,
        statusTransitions: this.contractService.toJson([transition]),
        timezone: params.input.timezone,
        title: params.input.title,
      },
    })) as SchedulerPostGroup;
    await admitAgentPost(
      tx,
      {
        ...params.provenance,
        description: params.input.baseContent,
        groupId: group.id,
        organizationId: params.organizationId,
      },
      { replacesDraftId: params.provenance?.replacesDraftId },
    );

    const targets = await this.createPostGroupTargets(tx, params, {
      brandId,
      credentials,
      group,
      readinessByCredential,
      validations,
    });

    return this.contractService.toReleaseGroup(group, targets);
  }

  async assertCampaignScope(
    tx: SchedulerTx,
    organizationId: string,
    campaignId: string,
    brandId: string | null,
  ): Promise<void> {
    if (!brandId) {
      throw new NotFoundException('Campaign', campaignId);
    }
    const campaign = await tx.campaign.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, { brandId, id: campaignId }),
    });
    if (!campaign) {
      throw new NotFoundException('Campaign', campaignId);
    }
  }

  private async createPostGroupTargets(
    tx: SchedulerTx,
    params: CreatePostGroupParams,
    context: CreatePostGroupTargetsContext,
  ): Promise<SchedulerPostTarget[]> {
    const category = await this.resolveTargetCategory(
      tx,
      params.organizationId,
      params.input.media,
    );
    const targets: SchedulerPostTarget[] = [];
    for (const [index, target] of params.input.targets.entries()) {
      const credential = context.credentials.get(target.credentialId);
      if (!credential) {
        throw new BadRequestException(
          `Credential ${target.credentialId} is not available for this organization.`,
        );
      }

      const validation = context.validations[index];
      if (!validation) {
        throw new BadRequestException(
          'Missing channel target validation result.',
        );
      }

      const targetSettings = normalizeChannelTargetSettings(
        target.platform,
        target.settings ?? {},
      );
      const quoteTweetId = resolveQuoteTweetId(target.platform, targetSettings);

      const created = (await tx.post.create({
        data: {
          campaignId: context.group.campaignId,
          ...(quoteTweetId && { quoteTweetId }),
          ...(params.provenance?.agentContextSource && {
            agentContextSource: params.provenance.agentContextSource,
          }),
          ...(params.provenance?.agentContextVersion !== undefined && {
            agentContextVersion: params.provenance.agentContextVersion,
          }),
          ...(params.provenance?.contentRunId && {
            contentRunId: params.provenance.contentRunId,
          }),
          ...(params.provenance?.workflowExecutionId && {
            workflowExecutionId: params.provenance.workflowExecutionId,
          }),
          ...(params.provenance?.agentStrategyId && {
            agentStrategyId: params.provenance.agentStrategyId,
          }),
          ...(params.provenance?.agentThreadId && {
            agentThreadId: params.provenance.agentThreadId,
          }),
          ...(params.provenance?.sourceArticleId && {
            entityArticleId: params.provenance.sourceArticleId,
            entityModel: PostEntityModel.ARTICLE,
          }),
          ...(params.provenance?.sourceNewsletterId && {
            entityModel: PostEntityModel.NEWSLETTER,
            entityNewsletterId: params.provenance.sourceNewsletterId,
          }),
          brandId: context.brandId,
          category,
          credentialId: target.credentialId,
          description: this.contractService.readTargetCaption(
            target.caption,
            params.input.baseContent,
          ),
          groupId: context.group.id,
          ingredientLinks: this.contractService.buildIngredientLinks(
            params.input.media,
          ),
          label: params.input.title,
          order: target.order ?? index,
          organizationId: params.organizationId,
          platform: target.platform,
          ...(params.provenance?.source && {
            source: params.provenance.source,
          }),
          ...(params.provenance?.sourceActionId && {
            sourceActionId: params.provenance.sourceActionId,
          }),
          scheduledDate:
            this.contractService.toDate(target.scheduledDate) ??
            context.group.scheduledAt,
          targetAttachments: this.contractService.toJson(
            target.attachments ?? [],
          ),
          targetExecutionState: this.contractService.toTargetState(
            params.status,
          ),
          targetReadiness: this.contractService.toReadinessJson(
            context.readinessByCredential.get(target.credentialId) ??
              validation.readiness,
          ),
          targetSettings: this.contractService.toJson({
            ...targetSettings,
            ...(params.input.postingSetId
              ? { postingSetId: params.input.postingSetId }
              : {}),
            ...(params.provenance?.autoPublishPolicyId
              ? { autoPublishPolicyId: params.provenance.autoPublishPolicyId }
              : {}),
            ...(params.provenance?.postingSetId
              ? { postingSetId: params.provenance.postingSetId }
              : {}),
          }),
          visibility: target.visibility,
          targetValidationIssues:
            this.contractService.validationIssues(validation),
          targetValidationState: validation.validationState,
          timezone: target.timezone ?? params.input.timezone,
          userId: params.userId,
        },
      })) as SchedulerPostTarget;

      await this.createAttachmentPosts(tx, {
        brandId: context.brandId,
        group: context.group,
        input: params.input,
        parent: created,
        target,
        userId: params.userId,
      });

      targets.push(created);
    }

    return targets;
  }

  /**
   * The input with the kind of every media item set. A caller may leave it out:
   * the Library asset says whether it is a picture or a video. Channel rules
   * count only media with a kind, so a missing one read as no media (#11425).
   */
  async withMediaKinds<
    T extends { media?: CreatePostGroupParams['input']['media'] },
  >(
    tx: SchedulerTx,
    organizationId: string,
    input: T,
    edited?: { groupId: string },
  ): Promise<T> {
    if (!input.media?.some((item) => !item.kind)) return input;
    const categories = new Map(
      (
        await this.readReleaseMedia(tx, organizationId, input.media, edited)
      ).map(({ category, id }) => [id, category]),
    );
    return {
      ...input,
      media: input.media.map((item) => {
        const kind =
          item.kind ||
          mediaKindForIngredientCategory(categories.get(item.assetId));
        return kind ? { ...item, kind } : item;
      }),
    };
  }

  /**
   * Targets share the release media, so their Post category comes from the
   * linked ingredients' own categories. Left at the column default (TEXT), a
   * video target reads as an image to channel validation and publishers.
   * `edited` is the release being rewritten: it may keep media deleted since.
   */
  async resolveTargetCategory(
    tx: SchedulerTx,
    organizationId: string,
    media: CreatePostGroupParams['input']['media'],
    edited?: { groupId: string },
  ): Promise<PostCategory> {
    if (!media?.length) {
      return PostCategory.TEXT;
    }
    const ingredients = await this.readReleaseMedia(
      tx,
      organizationId,
      media,
      edited,
    );
    return postCategoryForIngredientCategories(
      ingredients.map((ingredient) => ingredient.category),
    );
  }

  /** The Library assets a release names; one it may not use is refused. */
  private async readReleaseMedia(
    tx: SchedulerTx,
    organizationId: string,
    media: NonNullable<CreatePostGroupParams['input']['media']>,
    edited?: { groupId: string },
  ): Promise<{ category: string; id: string }[]> {
    const ingredientIds = media.map((item) => item.assetId);
    // tenant-scope-ignore: filtered by organizationId below; only the edited release may keep media deleted from the Library since
    const ingredients = await tx.ingredient.findMany({
      select: { category: true, id: true },
      where: {
        ...attachableMediaWhere(organizationId, edited),
        id: { in: ingredientIds },
        organizationId,
      },
    });
    // A release names its media by id; one that is not this organization's is
    // refused here, before any target links it.
    const owned = new Set(ingredients.map((ingredient) => ingredient.id));
    const foreign = ingredientIds.find((id) => !owned.has(id));
    if (foreign !== undefined) {
      throw new BadRequestException(
        `Media ${foreign} not found or does not belong to your organization`,
      );
    }
    return ingredients;
  }

  async findByIdempotencyKey(
    organizationId: string,
    idempotencyKey: string,
  ): Promise<IReleaseGroup | undefined> {
    const group = (await this.prisma.postGroup.findFirst({
      where: scopedWhere(organizationId, { idempotencyKey }),
    })) as SchedulerPostGroup | null;

    return group ? this.hydrateReleaseGroup(organizationId, group) : undefined;
  }

  /** The latest releases whose key starts with `keyPrefix`, newest first. */
  async listByIdempotencyKeyPrefix(
    organizationId: string,
    keyPrefix: string,
  ): Promise<IReleaseGroup[]> {
    const groups = (await this.prisma.postGroup.findMany({
      orderBy: { createdAt: 'desc' },
      where: scopedWhere(organizationId, {
        idempotencyKey: { startsWith: keyPrefix },
      }),
      take: KEY_PREFIX_RELEASE_LIMIT,
    })) as SchedulerPostGroup[];
    return Promise.all(
      groups.map((group) => this.hydrateReleaseGroup(organizationId, group)),
    );
  }

  private async hydrateReleaseGroup(
    organizationId: string,
    group: SchedulerPostGroup,
  ): Promise<IReleaseGroup> {
    const targets = await this.getTargets(
      this.prisma,
      organizationId,
      group.id,
    );
    const analyticsByTarget = await this.getLatestTargetAnalytics(
      this.prisma,
      organizationId,
      targets,
    );
    return this.contractService.toReleaseGroup(
      group,
      targets,
      analyticsByTarget,
    );
  }

  /**
   * How many groups hold `idempotencyKey` or `<idempotencyKey>:<n>`. Deleted
   * groups count: they still occupy their unique-index entry.
   */
  countByIdempotencyKeyPrefix(
    organizationId: string,
    idempotencyKey: string,
  ): Promise<number> {
    // tenant-scope-ignore: counts holders of the [organizationId, idempotencyKey] unique index; a soft-deleted group still holds its key, so it must be counted.
    return this.prisma.postGroup.count({
      where: {
        idempotencyKey: { startsWith: idempotencyKey },
        organizationId,
      },
    });
  }

  /**
   * One page of the release list.
   *
   * A release's status, provenance and effective schedule are derived from its
   * target rows and `Post` carries no relation back to `PostGroup`, so Prisma
   * `skip`/`take` cannot express the list. One SQL statement
   * (`post-group-release-list.query.ts`) rolls the targets up, derives the
   * status, applies every filter and the sort, and returns only the page's ids
   * with the total; just those releases are then hydrated in full (targets,
   * tags, media, analytics). `limit` defaults to a page so no caller receives
   * the whole history.
   */
  async listReleaseGroups(
    query: ReleaseGroupListQuery,
  ): Promise<ReleaseGroupListResult> {
    const page = query.page ?? 1;
    const limit = query.limit ?? DEFAULT_RELEASE_LIST_PAGE_SIZE;
    // sql-risk-audit: ignore raw-sql-review -- Every read is bound to organizationId and isDeleted = false; the rollup is served by posts_group_target_execution_idx and the statement returns one page of ids, never the release history.
    const rows = await runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<ReleaseListPageRow[]>(
        buildReleaseListPageSql(query, { limit, offset: (page - 1) * limit }),
      ),
    );
    const totalDocs = await this.resolveReleaseListTotal(query, page, rows);
    const pageEntries = rows.map((row) => ({
      id: row.id,
      isSynthetic: row.isSynthetic,
    }));

    const records = await this.hydrateReleasePage(
      query.organizationId,
      pageEntries,
    );
    const analyticsByTarget = await this.getLatestTargetAnalytics(
      this.prisma,
      query.organizationId,
      records.flatMap((record) => record.targets),
    );
    const docs = records.map((record) =>
      this.contractService.toReleaseGroup(
        record.group,
        record.targets,
        analyticsByTarget,
      ),
    );

    return buildPaginatedResult(docs, totalDocs, page, limit);
  }

  /**
   * The page query carries the total on every row. A page past the end has no
   * rows, so the total is counted separately to keep the paging links honest.
   */
  private async resolveReleaseListTotal(
    query: ReleaseGroupListQuery,
    page: number,
    rows: readonly ReleaseListPageRow[],
  ): Promise<number> {
    if (rows.length > 0) {
      return Number(rows[0]?.totalDocs ?? 0);
    }
    if (page === 1) {
      return 0;
    }
    // sql-risk-audit: ignore raw-sql-review -- Same tenant-bound statement as the page query, reduced to a count for out-of-range pages.
    const [counted] = await runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<Pick<ReleaseListPageRow, 'totalDocs'>[]>(
        buildReleaseListCountSql(query),
      ),
    );
    return Number(counted?.totalDocs ?? 0);
  }

  /** Full group and target rows for just the releases on the requested page. */
  private async hydrateReleasePage(
    organizationId: string,
    pageEntries: readonly ReleasePageEntry[],
  ): Promise<ReleaseProjectionRecord[]> {
    const groupIds = pageEntries
      .filter((entry) => !entry.isSynthetic)
      .map((entry) => entry.id);
    const ungroupedIds = pageEntries
      .filter((entry) => entry.isSynthetic)
      .map((entry) => entry.id);

    const [groups, targetRows, ungroupedRows] = await Promise.all([
      groupIds.length > 0
        ? (this.prisma.postGroup.findMany({
            select: SCHEDULER_POST_GROUP_SELECT,
            where: scopedWhere(organizationId, { id: { in: groupIds } }),
          }) as Promise<SchedulerPostGroup[]>)
        : Promise.resolve([] as SchedulerPostGroup[]),
      groupIds.length > 0
        ? (this.prisma.post.findMany({
            orderBy: [
              { groupId: 'asc' },
              { order: 'asc' },
              { createdAt: 'asc' },
              { id: 'asc' },
            ],
            select: SCHEDULER_POST_TARGET_SELECT,
            where: scopedWhere(organizationId, {
              credentialId: { not: null },
              groupId: { in: groupIds },
              parentId: null,
              platform: { not: null },
            }),
          }) as Promise<SchedulerPostTargetRow[]>)
        : Promise.resolve([] as SchedulerPostTargetRow[]),
      ungroupedIds.length > 0
        ? (this.prisma.post.findMany({
            select: SCHEDULER_POST_TARGET_SELECT,
            where: scopedWhere(organizationId, {
              credentialId: { not: null },
              groupId: null,
              id: { in: ungroupedIds },
              parentId: null,
              platform: { not: null },
            }),
          }) as Promise<SchedulerPostTargetRow[]>)
        : Promise.resolve([] as SchedulerPostTargetRow[]),
    ]);

    const groupsById = new Map(groups.map((group) => [group.id, group]));
    const targetsByGroup = new Map<string, SchedulerPostTarget[]>();
    for (const target of targetRows.filter(isSchedulerPostTarget)) {
      if (!target.groupId) {
        continue;
      }
      const currentTargets = targetsByGroup.get(target.groupId) ?? [];
      currentTargets.push(target);
      targetsByGroup.set(target.groupId, currentTargets);
    }
    const ungroupedById = new Map(
      ungroupedRows
        .filter(isSchedulerPostTarget)
        .map((target) => [target.id, target]),
    );

    const records: ReleaseProjectionRecord[] = [];
    for (const entry of pageEntries) {
      const { id } = entry;
      if (entry.isSynthetic) {
        const target = ungroupedById.get(id);
        const group = target
          ? toSyntheticReleaseGroup(target, organizationId)
          : null;
        if (target && group) {
          records.push({ group, targets: [target] });
        }
        continue;
      }
      const group = groupsById.get(id);
      const targets = targetsByGroup.get(id) ?? [];
      if (group && targets.length > 0) {
        records.push({ group, targets });
      }
    }

    return records;
  }

  async resolveCredentials(
    tx: Pick<SchedulerTx, 'credential'>,
    organizationId: string,
    targets: readonly ChannelTargetInput[],
  ): Promise<Map<string, SchedulerCredential>> {
    // A legacy target can persist without a credential. It gets the missing
    // credential answer before Prisma sees a null id.
    const ids: string[] = [];
    for (const target of targets) {
      const credentialId: string | null | undefined = target.credentialId;
      if (!credentialId) {
        throw new BadRequestException(
          'Channel target has no credential connected to this organization.',
        );
      }
      if (!ids.includes(credentialId)) {
        ids.push(credentialId);
      }
    }
    const credentials = (await tx.credential.findMany({
      select: {
        brandId: true,
        id: true,
        isConnected: true,
        organizationId: true,
        platform: true,
      },
      where: scopedWhere(organizationId, { id: { in: ids } }),
    })) as SchedulerCredential[];
    const byId = new Map(
      credentials.map((credential) => [credential.id, credential]),
    );

    for (const target of targets) {
      const credential = byId.get(target.credentialId);
      if (!credential) {
        throw new BadRequestException(
          `Credential ${target.credentialId} is not connected to this organization.`,
        );
      }
      if (
        String(credential.platform).toLowerCase() !==
        String(target.platform).toLowerCase()
      ) {
        throw new BadRequestException(
          `Credential ${target.credentialId} is for ${credential.platform}, not ${target.platform}.`,
        );
      }
      if (!credential.isConnected) {
        throw new BadRequestException(
          `Credential ${target.credentialId} is not connected.`,
        );
      }
      // Creating, validating and retargeting a release all pass here.
      assertPlatformAvailable(credential.platform);
    }

    return byId;
  }

  async resolveBrandId(
    tx: Pick<SchedulerTx, 'brand'>,
    organizationId: string,
    requestedBrandId: string | undefined,
    credentials: ReadonlyMap<string, SchedulerCredential>,
  ): Promise<string> {
    const brandId =
      requestedBrandId ??
      [...credentials.values()].find((credential) => credential.brandId)
        ?.brandId ??
      undefined;

    if (!brandId) {
      throw new BadRequestException(
        'brandId is required when scheduler credentials are not brand-scoped.',
      );
    }

    const brand = await tx.brand.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, { id: brandId }),
    });

    if (!brand) {
      throw new BadRequestException(
        `Brand ${brandId} is not available for this organization.`,
      );
    }

    for (const credential of credentials.values()) {
      if (credential.brandId && credential.brandId !== brandId) {
        throw new BadRequestException(
          `Credential ${credential.id} belongs to a different brand.`,
        );
      }
    }

    return brandId;
  }

  async createAttachmentPosts(
    tx: Pick<SchedulerTx, 'post'>,
    params: CreateAttachmentPostsParams,
  ): Promise<void> {
    const attachments = planAttachmentPosts({
      platform: params.target.platform,
      releaseAttachments: params.input.attachments ?? [],
      targetAttachments: params.target.attachments ?? [],
    });

    for (const attachment of attachments) {
      await tx.post.create({
        data: buildAttachmentPostData({
          attachment,
          brandId: params.brandId,
          groupId: params.group.id,
          organizationId: params.group.organizationId,
          parent: params.parent,
          releaseTitle: params.group.title,
          userId: params.userId,
        }),
      });
    }
  }

  async getGroupOrThrow(
    client: Pick<SchedulerTx, 'postGroup'>,
    organizationId: string,
    groupId: string,
  ): Promise<SchedulerPostGroup> {
    const group = (await client.postGroup.findFirst({
      where: scopedWhere(organizationId, { id: groupId }),
    })) as SchedulerPostGroup | null;

    if (!group) {
      throw new NotFoundException('PostGroup', groupId);
    }

    return group;
  }

  async getTargetOrThrow(
    client: Pick<SchedulerTx, 'post'>,
    organizationId: string,
    groupId: string,
    targetId: string,
  ): Promise<SchedulerPostTarget> {
    const target = (await client.post.findFirst({
      include: {
        ingredientLinks: orderedPostIngredientLinks(
          { select: { category: true, id: true } },
          { organizationId },
        ),
      },
      where: scopedWhere(organizationId, { groupId, id: targetId }),
    })) as Parameters<typeof flattenPostIngredients>[0] | null;

    // A post in the group without a credential or platform (a thread child, a
    // legacy row) is not a channel target. getTargets drops the same rows.
    const flattened = target
      ? (flattenPostIngredients(target) as unknown as SchedulerPostTargetRow)
      : null;
    if (!flattened || !isSchedulerPostTarget(flattened)) {
      throw new NotFoundException('ChannelTarget', targetId);
    }

    return flattened;
  }

  async getTargets(
    client: Pick<SchedulerTx, 'post'>,
    organizationId: string,
    groupId: string,
  ): Promise<SchedulerPostTarget[]> {
    const rows = (await client.post.findMany({
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: SCHEDULER_POST_TARGET_SELECT,
      where: scopedWhere(organizationId, {
        credentialId: { not: null },
        groupId,
        parentId: null,
        platform: { not: null },
      }),
    })) as SchedulerPostTargetRow[];

    return rows.filter(isSchedulerPostTarget);
  }

  async getLatestTargetAnalytics(
    client: Pick<SchedulerTx, '$queryRaw'>,
    organizationId: string,
    targets: readonly SchedulerPostTarget[],
  ): Promise<Map<string, SchedulerPostAnalytics>> {
    const targetIds = [...new Set(targets.map((target) => target.id))];
    const brandIds = [
      ...new Set(
        targets.flatMap((target) => (target.brandId ? [target.brandId] : [])),
      ),
    ];
    const platforms = [
      ...new Set(targets.map((target) => target.platform.toUpperCase())),
    ];
    if (
      targetIds.length === 0 ||
      brandIds.length === 0 ||
      platforms.length === 0
    ) {
      return new Map();
    }

    let rows: SchedulerPostAnalytics[];
    try {
      rows = await runHandledRawSql('checked-records', () =>
        client.$queryRaw<SchedulerPostAnalytics[]>(Prisma.sql`
        SELECT DISTINCT ON ("postId")
          "brandId",
          "date",
          "engagementRate",
          "id",
          "impressions",
          "organizationId",
          "platform"::text AS "platform",
          "postId",
          "totalComments",
          "totalLikes",
          "totalSaves",
          "totalShares",
          "totalViews",
          "updatedAt"
        FROM "post_analytics"
        WHERE "organizationId" = ${organizationId}
          AND "brandId" IN (${Prisma.join(brandIds)})
          AND "postId" IN (${Prisma.join(targetIds)})
          AND "platform"::text IN (${Prisma.join(platforms)})
        ORDER BY "postId", "date" DESC, "updatedAt" DESC, "id"
      `),
      );
    } catch {
      return new Map();
    }
    const targetsById = new Map(targets.map((target) => [target.id, target]));
    const analyticsByTarget = new Map<string, SchedulerPostAnalytics>();

    for (const row of rows) {
      const target = targetsById.get(row.postId);
      if (
        !target ||
        row.organizationId !== organizationId ||
        row.brandId !== target.brandId ||
        row.platform.toLowerCase() !== target.platform.toLowerCase()
      ) {
        continue;
      }
      analyticsByTarget.set(row.postId, row);
    }

    return analyticsByTarget;
  }

  /**
   * Releases that deliver one Article or Newsletter to its connected
   * long-form accounts (#6753), newest first. The link is the target Post's
   * `entityArticleId` / `entityNewsletterId`, written at release creation.
   */
  async listSourceReleases(
    client: Pick<SchedulerTx, '$queryRaw' | 'post' | 'postGroup'>,
    organizationId: string,
    source: LongFormDeliverySource,
  ): Promise<IReleaseGroup[]> {
    const rows = await client.post.findMany({
      distinct: ['groupId'],
      orderBy: { createdAt: 'desc' },
      select: { groupId: true },
      take: SOURCE_RELEASE_LIMIT,
      where: scopedWhere(organizationId, {
        ...('articleId' in source
          ? { entityArticleId: source.articleId }
          : { entityNewsletterId: source.newsletterId }),
        groupId: { not: null },
        parentId: null,
      }),
    });

    return Promise.all(
      rows.flatMap((row) =>
        row.groupId
          ? [this.hydrateWithDerivedStatus(client, organizationId, row.groupId)]
          : [],
      ),
    );
  }

  /** Refuses to move the schedule of a release whose targets have published. */
  async assertUnlocked(
    tx: Pick<SchedulerTx, 'post'>,
    organizationId: string,
    groupId: string,
  ): Promise<void> {
    const targets = await this.getTargets(tx, organizationId, groupId);
    assertReleaseScheduleUnlocked(
      this.contractService.deriveReleaseStatus(
        groupId,
        targets.map((target) => target.targetExecutionState),
      ),
    );
  }

  async hydrateWithDerivedStatus(
    tx: Pick<SchedulerTx, '$queryRaw' | 'post' | 'postGroup'>,
    organizationId: string,
    groupId: string,
  ): Promise<IReleaseGroup> {
    const group = await this.getGroupOrThrow(tx, organizationId, groupId);
    const targets = await this.getTargets(tx, organizationId, group.id);
    const analyticsByTarget = await this.getLatestTargetAnalytics(
      tx,
      organizationId,
      targets,
    );
    return this.contractService.toReleaseGroup(
      group,
      targets,
      analyticsByTarget,
    );
  }
}
