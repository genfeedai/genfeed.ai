import { assertOrganizationBrand } from '@api/authorization/brand-access/assert-organization-brand.util';
import { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import type { CreateRssSourceDto } from '@api/collections/rss-sources/dto/create-rss-source.dto';
import type { RssSourcesQueryDto } from '@api/collections/rss-sources/dto/rss-sources-query.dto';
import type { UpdateRssSourceDto } from '@api/collections/rss-sources/dto/update-rss-source.dto';
import type {
  RssSourceDocument,
  RssSourceScope,
} from '@api/collections/rss-sources/schemas/rss-source.schema';
import {
  errorMessage,
  parseCreateRssSourceInput,
  parseStoredTargetChannels,
  parseUpdateRssSourceInput,
  type StoredPostingSignatureRow,
  type StoredRssSourceRow,
  summarizeItemRuns,
  toCredentialPlatform,
} from '@api/collections/rss-sources/services/rss-source-persistence.helpers';
import { fetchFeedXml } from '@api/collections/rss-sources/utils/fetch-feed-xml.util';
import { MAX_FOR_EACH_ITEMS } from '@api/collections/workflows/system-workflow-for-each.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  PostVisibility,
  parseRssApprovalMode,
  parseRssImportPolicy,
  ReleaseAttachmentKind,
  ReleaseStatus,
  RssApprovalMode,
  RssFeedItemStatus,
  RssImportPolicy,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  type ParsedRssFeedItem,
  parseRssFeed,
  type RssTargetChannel,
  rssItemDedupeKey,
} from '@genfeedai/contracts/api-types/contracts/rss-sources.contract';
import type { ChannelTargetInput } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { toPrismaJson } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

const RSS_SCHEDULE_DELAY_MS = 5 * 60 * 1000;
/** How old an entry of a long feed may be to go out by itself. */
const LONG_FEED_NEW_ENTRY_MS = 24 * 60 * 60 * 1000;

/** A post in one of these was never handed to its channel. */
const UNSENT_STATES = new Set<TargetExecutionState>([
  TargetExecutionState.DRAFT,
  TargetExecutionState.PAUSED,
]);

const SIGNATURE_SELECT = {
  body: true,
  id: true,
  isEnabled: true,
  platforms: true,
} as const;

export type RssSourceWorkflowRequest = RssSourceScope & { sourceId: string };

export type RssItemWorkflowRequest = {
  channels: RssTargetChannel[];
  context: RssSourceScope;
  item: ParsedRssFeedItem;
  signatures: StoredPostingSignatureRow[];
  source: StoredRssSourceRow;
};

export type RssItemClaim = RssItemWorkflowRequest & {
  itemRowId: string;
  outcome?: 'skipped';
  shouldImport: boolean;
  shouldPublish: boolean;
  targets: ChannelTargetInput[];
};

export type RssItemRelease = RssItemClaim & { releaseId: string };

@Traced()
@Injectable()
export class RssSourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly postGroupsService: PostGroupsService,
  ) {}

  async createScoped(
    dto: CreateRssSourceDto,
    context: RssSourceScope,
  ): Promise<RssSourceDocument> {
    const input = parseCreateRssSourceInput(dto);
    if (input.brandId) {
      await assertOrganizationBrand(
        this.prisma,
        context.organizationId,
        input.brandId,
      );
    }
    const created = await this.delegate().create({
      data: {
        approvalMode: input.approvalMode ?? RssApprovalMode.APPROVAL,
        brandId: input.brandId ?? context.brandId ?? null,
        feedUrl: input.feedUrl,
        importPolicy: input.importPolicy ?? RssImportPolicy.DRAFT,
        isEnabled: input.isEnabled ?? true,
        label: input.label,
        organizationId: context.organizationId,
        targetChannels: toPrismaJson(input.targetChannels),
        timezone: input.timezone ?? 'UTC',
        userId: context.userId,
      },
    });
    return this.toDocument(created);
  }

  async findAllScoped(context: RssSourceScope, query: RssSourcesQueryDto) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));
    const where = scopedWhere(context.organizationId, {
      ...(query.brandId ? { brandId: query.brandId } : {}),
      ...(query.isEnabled === undefined ? {} : { isEnabled: query.isEnabled }),
      ...(query.label ? { label: query.label } : {}),
    });
    const [docs, total] = await Promise.all([
      this.delegate().findMany({
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        where,
      }),
      this.delegate().count({ where }),
    ]);

    return {
      docs: docs.map((row) => this.toDocument(row)),
      limit,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      total,
    };
  }

  async findOneScoped(
    id: string,
    context: RssSourceScope,
  ): Promise<RssSourceDocument> {
    const row = await this.requireRow(id, context);
    return this.toDocument(row);
  }

  async updateScoped(
    id: string,
    dto: UpdateRssSourceDto,
    context: RssSourceScope,
  ): Promise<RssSourceDocument> {
    const existing = await this.requireRow(id, context);
    const input = parseUpdateRssSourceInput(dto);
    if (input.brandId) {
      await assertOrganizationBrand(
        this.prisma,
        context.organizationId,
        input.brandId,
      );
    }
    const updated = await this.delegate().update({
      data: {
        ...(input.approvalMode === undefined
          ? {}
          : { approvalMode: input.approvalMode }),
        ...(input.brandId === undefined ? {} : { brandId: input.brandId }),
        ...(input.feedUrl === undefined ? {} : { feedUrl: input.feedUrl }),
        ...(input.importPolicy === undefined
          ? {}
          : { importPolicy: input.importPolicy }),
        ...(input.isEnabled === undefined
          ? {}
          : { isEnabled: input.isEnabled }),
        ...(input.label === undefined ? {} : { label: input.label }),
        ...(input.targetChannels === undefined
          ? {}
          : { targetChannels: toPrismaJson(input.targetChannels) }),
        ...(input.timezone === undefined ? {} : { timezone: input.timezone }),
      },
      where: scopedWhere(context.organizationId, { id: existing.id }),
    });
    return this.toDocument(updated);
  }

  async removeScoped(id: string, context: RssSourceScope): Promise<void> {
    const existing = await this.requireRow(id, context);
    await this.delegate().update({
      data: { isDeleted: true },
      where: scopedWhere(context.organizationId, { id: existing.id }),
    });
  }

  async hasEnabledForSweep(): Promise<boolean> {
    const row = await this.delegate().findFirst({
      select: { id: true },
      where: { isDeleted: false, isEnabled: true },
    });
    return row !== null;
  }

  /** One page of the feeds to read, and the last feed of it when more follow. */
  async listEnabledForSweep(
    afterId?: string,
  ): Promise<{ nextAfterId?: string; sources: StoredRssSourceRow[] }> {
    const rows = (await this.delegate().findMany({
      orderBy: { id: 'asc' },
      take: MAX_FOR_EACH_ITEMS + 1,
      where: {
        isDeleted: false,
        isEnabled: true,
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
    })) as StoredRssSourceRow[];
    const sources = rows.slice(0, MAX_FOR_EACH_ITEMS);
    return {
      ...(rows.length > sources.length
        ? { nextAfterId: sources.at(-1)?.id }
        : {}),
      sources,
    };
  }

  async fetchWorkflowItems(
    request: RssSourceWorkflowRequest,
  ): Promise<{ items: RssItemWorkflowRequest[] }> {
    const source = await this.requireRow(request.sourceId, request);
    const channels = parseStoredTargetChannels(source.targetChannels);
    const xml = await fetchFeedXml(source.feedUrl);
    const feed = parseRssFeed(xml);
    const isLongFeed = feed.length > MAX_FOR_EACH_ITEMS;
    const items = await this.withinOnePoll(source, feed);
    const signatures = await this.loadSignatures(
      channels,
      request.organizationId,
    );
    return {
      items: items.map((item) => ({
        channels,
        context: {
          ...(request.brandId ? { brandId: request.brandId } : {}),
          organizationId: request.organizationId,
          userId: request.userId,
        },
        item,
        signatures,
        source:
          isLongFeed && !this.isNewSinceLastPoll(source, item)
            ? { ...source, importPolicy: RssImportPolicy.DRAFT }
            : source,
      })),
    };
  }

  /**
   * The old entries of a long feed only become drafts, whatever the source is
   * set to: they would all go out at once. New is what came after the last poll,
   * at most a day ago; an entry without a date counts as old.
   */
  private isNewSinceLastPoll(
    { lastPolledAt }: StoredRssSourceRow,
    { publishedAt }: ParsedRssFeedItem,
  ): boolean {
    if (!lastPolledAt || !publishedAt) return false;
    const published = new Date(publishedAt).getTime();
    return (
      published > lastPolledAt.getTime() &&
      published > Date.now() - LONG_FEED_NEW_ENTRY_MS
    );
  }

  /**
   * One poll takes a limited number of entries. From a longer feed it takes the
   * first ones that are not imported yet, so the next polls get to the rest.
   */
  private async withinOnePoll(
    source: StoredRssSourceRow,
    items: ParsedRssFeedItem[],
  ): Promise<ParsedRssFeedItem[]> {
    if (items.length <= MAX_FOR_EACH_ITEMS) return items;
    const due: ParsedRssFeedItem[] = [];
    for (
      let start = 0;
      start < items.length && due.length < MAX_FOR_EACH_ITEMS;
      start += MAX_FOR_EACH_ITEMS
    ) {
      const page = items.slice(start, start + MAX_FOR_EACH_ITEMS);
      const imported = await this.prisma.rssFeedItem.findMany({
        select: { guid: true },
        take: page.length,
        where: scopedWhere(source.organizationId, {
          guid: { in: page.map(({ guid }) => guid) },
          rssSourceId: source.id,
          status: RssFeedItemStatus.IMPORTED,
        }),
      });
      const guids = new Set(imported.map(({ guid }) => guid));
      due.push(...page.filter(({ guid }) => !guids.has(guid)));
    }
    return due.slice(0, MAX_FOR_EACH_ITEMS);
  }

  async claimWorkflowItem(
    request: RssItemWorkflowRequest,
  ): Promise<RssItemClaim> {
    const { channels, item, signatures, source } = request;
    const existing = await this.prisma.rssFeedItem.findFirst({
      where: scopedWhere(source.organizationId, {
        guid: item.guid,
        rssSourceId: source.id,
      }),
    });

    if (existing?.status === RssFeedItemStatus.IMPORTED) {
      return {
        ...request,
        itemRowId: existing.id,
        outcome: 'skipped',
        shouldImport: false,
        shouldPublish: false,
        targets: [],
      };
    }

    const itemRow =
      existing ??
      (await this.prisma.rssFeedItem.create({
        data: {
          brandId: source.brandId,
          guid: item.guid,
          imageUrl: item.imageUrl,
          organizationId: source.organizationId,
          publishedAt: item.publishedAt ? new Date(item.publishedAt) : null,
          rssSourceId: source.id,
          status: RssFeedItemStatus.PENDING,
          summary: item.summary,
          title: item.title,
          url: item.url,
          userId: source.userId,
        },
      }));

    const scheduledDate = this.resolveScheduledDate(source);
    const targets = this.toChannelTargets(
      channels,
      signatures,
      scheduledDate,
      source.timezone,
    );
    if (targets.length === 0) {
      await this.prisma.rssFeedItem.update({
        data: {
          error: 'No valid target channels.',
          status: RssFeedItemStatus.SKIPPED,
        },
        where: scopedWhere(source.organizationId, { id: itemRow.id }),
      });
      return {
        ...request,
        itemRowId: itemRow.id,
        outcome: 'skipped',
        shouldImport: false,
        shouldPublish: false,
        targets,
      };
    }
    return {
      ...request,
      itemRowId: itemRow.id,
      shouldImport: true,
      shouldPublish:
        source.importPolicy === RssImportPolicy.PUBLISH_NOW &&
        source.approvalMode === RssApprovalMode.AUTO,
      targets,
    };
  }

  async createWorkflowRelease(claim: RssItemClaim): Promise<RssItemRelease> {
    const { context, item, source } = claim;
    const scheduledDate = this.resolveScheduledDate(source);
    const release = await this.postGroupsService.create(
      context.organizationId,
      context.userId,
      {
        baseContent: this.buildBaseContent(item),
        ...(source.brandId ? { brandId: source.brandId } : {}),
        idempotencyKey: rssItemDedupeKey(source.id, item),
        rssFeedItemId: claim.itemRowId,
        rssSourceId: source.id,
        ...(scheduledDate ? { scheduledDate } : {}),
        status: this.resolveReleaseStatus(source),
        targets: claim.targets,
        timezone: source.timezone,
        title: item.title,
      },
      rssItemDedupeKey(source.id, item),
      { source: 'rss' },
    );
    return { ...claim, releaseId: release.id };
  }

  async publishWorkflowRelease(
    release: RssItemRelease,
  ): Promise<RssItemRelease> {
    const { organizationId, userId } = release.context;
    const { targets = [] } = await this.postGroupsService.getOne(
      organizationId,
      release.releaseId,
    );
    // An earlier poll may have sent this entry, or some of its posts, and
    // stopped before it could say so. Those are not sent a second time.
    const unsent = targets.filter(({ executionState }) =>
      UNSENT_STATES.has(executionState),
    );
    if (unsent.length === targets.length) {
      await this.postGroupsService.publishNow(
        organizationId,
        userId,
        release.releaseId,
      );
      return release;
    }
    const refusals: unknown[] = [];
    for (const { id } of unsent) {
      try {
        await this.postGroupsService.publishTargetNow(
          organizationId,
          userId,
          release.releaseId,
          id,
        );
      } catch (error: unknown) {
        refusals.push(error);
      }
    }
    if (refusals.length > 0) throw refusals[0];
    return release;
  }

  async finalizeWorkflowItem(
    request: RssItemWorkflowRequest,
    outcome: RssItemClaim | RssItemRelease | undefined,
    failure?: unknown,
  ): Promise<{ outcome: 'failed' | 'imported' | 'skipped' }> {
    // The claim node owns the row identity; only a failure raised before the
    // claim ran has to fall back to the feed guid to find the row.
    const itemRowId =
      outcome?.itemRowId ??
      (
        await this.prisma.rssFeedItem.findFirst({
          select: { id: true },
          where: scopedWhere(request.source.organizationId, {
            guid: request.item.guid,
            rssSourceId: request.source.id,
          }),
        })
      )?.id;
    if (!itemRowId) throw new Error('RSS feed item claim is missing');
    if (failure) {
      await this.prisma.rssFeedItem.update({
        data: {
          error: errorMessage(failure),
          status: RssFeedItemStatus.FAILED,
        },
        where: scopedWhere(request.source.organizationId, { id: itemRowId }),
      });
      return { outcome: 'failed' };
    }
    if (outcome?.outcome === 'skipped') {
      return { outcome: 'skipped' };
    }
    const releaseId =
      outcome && 'releaseId' in outcome ? outcome.releaseId : null;
    if (!releaseId)
      throw new Error('RSS item finalization is missing a release');
    await this.prisma.rssFeedItem.update({
      data: {
        error: null,
        postGroupId: releaseId,
        status: RssFeedItemStatus.IMPORTED,
      },
      where: scopedWhere(request.source.organizationId, { id: itemRowId }),
    });
    return { outcome: 'imported' };
  }

  async finalizeWorkflowSource(
    request: RssSourceWorkflowRequest,
    results: unknown,
    failure?: unknown,
  ): Promise<RssSourceDocument> {
    const source = await this.requireRow(request.sourceId, request);
    const outcomes = summarizeItemRuns(results);
    const updated = await this.delegate().update({
      data: {
        failedCount: { increment: failure ? 1 : outcomes.failed },
        importedCount: { increment: outcomes.imported },
        lastError: failure ? errorMessage(failure) : outcomes.firstError,
        lastPolledAt: new Date(),
        skippedCount: { increment: outcomes.skipped },
      },
      where: scopedWhere(request.organizationId, { id: source.id }),
    });
    return this.toDocument(updated);
  }

  private resolveReleaseStatus(source: StoredRssSourceRow): ReleaseStatus {
    if (
      source.importPolicy === RssImportPolicy.DRAFT ||
      source.approvalMode === RssApprovalMode.APPROVAL
    ) {
      return ReleaseStatus.DRAFT;
    }

    if (
      source.importPolicy === RssImportPolicy.SCHEDULED &&
      source.approvalMode === RssApprovalMode.AUTO
    ) {
      return ReleaseStatus.SCHEDULED;
    }

    return ReleaseStatus.DRAFT;
  }

  private resolveScheduledDate(source: StoredRssSourceRow): string | undefined {
    if (
      source.importPolicy !== RssImportPolicy.SCHEDULED ||
      source.approvalMode !== RssApprovalMode.AUTO
    ) {
      return undefined;
    }
    return new Date(Date.now() + RSS_SCHEDULE_DELAY_MS).toISOString();
  }

  private buildBaseContent(item: ParsedRssFeedItem): string {
    const summary = item.summary?.trim() ?? '';
    if (summary && item.url) {
      return `${summary}\n\n${item.url}`;
    }
    return summary || item.url || item.title;
  }

  private toChannelTargets(
    channels: RssTargetChannel[],
    signatures: StoredPostingSignatureRow[],
    scheduledDate: string | undefined,
    timezone: string,
  ): ChannelTargetInput[] {
    const signatureById = new Map(
      signatures.map((signature) => [signature.id, signature]),
    );

    return channels.flatMap((channel, order) => {
      const platform = toCredentialPlatform(channel.platform);
      if (!platform) {
        return [];
      }

      const signature = channel.signatureId
        ? signatureById.get(channel.signatureId)
        : undefined;
      const attachments = signature?.isEnabled
        ? [
            {
              body: signature.body,
              kind: ReleaseAttachmentKind.SIGNATURE,
              order: 0,
              platform,
            },
          ]
        : undefined;

      return [
        {
          ...(attachments ? { attachments } : {}),
          credentialId: channel.credentialId,
          order,
          platform,
          ...(scheduledDate ? { scheduledDate } : {}),
          timezone,
          visibility: PostVisibility.PUBLIC,
        },
      ];
    });
  }

  private async loadSignatures(
    channels: RssTargetChannel[],
    organizationId: string,
  ): Promise<StoredPostingSignatureRow[]> {
    const signatureIds = channels.flatMap((channel) =>
      channel.signatureId ? [channel.signatureId] : [],
    );
    if (signatureIds.length === 0) {
      return [];
    }

    const rows = await this.prisma.postingSignature.findMany({
      select: SIGNATURE_SELECT,
      where: scopedWhere(organizationId, {
        id: { in: signatureIds },
        isEnabled: true,
      }),
    });
    return rows as StoredPostingSignatureRow[];
  }

  private async requireRow(
    id: string,
    context: RssSourceScope,
  ): Promise<StoredRssSourceRow> {
    if (!context.organizationId) {
      throw new BadRequestException('Organization context is required');
    }
    const row = await this.delegate().findFirst({
      where: scopedWhere(context.organizationId, { id }),
    });
    if (!row) {
      throw new NotFoundException('RSS source', id);
    }
    return row as StoredRssSourceRow;
  }

  private toDocument(row: StoredRssSourceRow): RssSourceDocument {
    return {
      approvalMode: parseRssApprovalMode(row.approvalMode),
      brandId: row.brandId,
      createdAt: row.createdAt,
      failedCount: row.failedCount,
      feedUrl: row.feedUrl,
      id: row.id,
      importedCount: row.importedCount,
      importPolicy: parseRssImportPolicy(row.importPolicy),
      isDeleted: row.isDeleted,
      isEnabled: row.isEnabled,
      label: row.label,
      lastError: row.lastError,
      lastPolledAt: row.lastPolledAt,
      organizationId: row.organizationId,
      skippedCount: row.skippedCount,
      targetChannels: parseStoredTargetChannels(row.targetChannels),
      timezone: row.timezone,
      updatedAt: row.updatedAt,
      userId: row.userId,
    };
  }

  private delegate() {
    return this.prisma.rssSource;
  }
}
