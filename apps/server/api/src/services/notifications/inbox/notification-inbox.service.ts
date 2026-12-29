import { isHeldToAssignedBrands } from '@api/authorization/brand-access/held-to-assigned-brands.util';
import { summarizeMcpApproval } from '@api/collections/mcp-approvals/utils/mcp-approval-summary.util';
import {
  readInboxActivity,
  readInboxFailure,
} from '@api/services/notifications/inbox/inbox-activity.util';
import { readAvatarTwinPayload } from '@api/services/notifications/inbox/inbox-avatar-twin.util';
import {
  breakoutRepurposeAction,
  readBreakoutRemixPayload,
} from '@api/services/notifications/inbox/inbox-breakout.util';
import {
  collaborationInboxItem,
  inboxSourceHref,
  readCollaborationPayload,
} from '@api/services/notifications/inbox/inbox-collaboration.util';
import { readDraftsReadyPayload } from '@api/services/notifications/inbox/inbox-drafts-ready.util';
import { withoutHiddenYoutubeAlerts } from '@api/services/notifications/inbox/inbox-hidden-youtube.util';
import {
  loadMarketplaceRequests,
  marketplaceInboxItem,
  visibleInboxEvent,
} from '@api/services/notifications/inbox/inbox-marketplace.util';
import { readPostCheckPayload } from '@api/services/notifications/inbox/inbox-post-check.util';
import { readAlertEmailPayload } from '@api/services/notifications/workflow-notifications/alert-email.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { ActivityKey } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createLibraryAssetRoute,
  createMessagesConversationRoute,
  createPublishingApprovalsRoute,
} from '@genfeedai/contracts/constants';
import {
  buildReviewInboxItemId,
  getActivityAlertPolicy,
  SOCIAL_REPLY_NOTIFICATION_TOPIC,
  SYSTEM_WORKFLOW_METADATA_KEY,
} from '@genfeedai/contracts/interfaces';
import { McpApprovalStatus, type Prisma } from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

const PAGE_LIMIT = 30;
/** The `NotificationEvent.sourceType` of an MCP tool approval request. */
const MCP_APPROVAL_SOURCE_TYPE = 'mcp_approval';
/** Unread approval alerts checked for settlement per inbox read. */
const SETTLE_APPROVAL_LIMIT = 200;

function parseInboxCursor(
  cursor?: string,
): Prisma.NotificationInboxItemWhereInput {
  let boundary: Prisma.NotificationInboxItemWhereInput = {};
  if (cursor) {
    if (typeof cursor !== 'string' || cursor.length > 400)
      throw new BadRequestException('Invalid inbox cursor');
    const [date, id, extra] = cursor.split('|');
    const occurredAt = new Date(date);
    if (
      extra !== undefined ||
      !id ||
      id.length > 200 ||
      !Number.isFinite(occurredAt.getTime()) ||
      occurredAt.toISOString() !== date
    )
      throw new BadRequestException('Invalid inbox cursor');
    boundary = {
      OR: [{ occurredAt: { lt: occurredAt } }, { occurredAt, id: { lt: id } }],
    };
  }
  return boundary;
}

/** Alerts that are not problems render as completed; the rest as failures. */
function readInboxOutcome(eventKey: string): 'completed' | 'failed' {
  const severity = getActivityAlertPolicy(eventKey)?.severity;
  return severity === 'success' || severity === 'info' ? 'completed' : 'failed';
}

function hasSystemWorkflowMetadata(metadata: Prisma.JsonValue): boolean {
  return Boolean(
    metadata &&
      typeof metadata === 'object' &&
      !Array.isArray(metadata) &&
      metadata[SYSTEM_WORKFLOW_METADATA_KEY],
  );
}

type SocialReplyInboxPayload = {
  accountHandle: string | null;
  brandId: string;
  /** Conversation holding the newest reply: the item's link target. */
  newestConversationId: string;
  replyCount: number;
};

function readSocialReplyPayload(
  topic: string,
  payload: Prisma.JsonValue,
): SocialReplyInboxPayload | null {
  if (
    topic !== SOCIAL_REPLY_NOTIFICATION_TOPIC ||
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    payload.kind !== 'social_reply' ||
    payload.version !== 2 ||
    typeof payload.brandId !== 'string' ||
    typeof payload.newestConversationId !== 'string' ||
    payload.newestConversationId.length === 0 ||
    payload.newestConversationId.length > 200 ||
    typeof payload.replyCount !== 'number' ||
    !Number.isInteger(payload.replyCount) ||
    payload.replyCount < 1
  ) {
    return null;
  }
  return {
    accountHandle:
      typeof payload.accountHandle === 'string' && payload.accountHandle
        ? payload.accountHandle.slice(0, 280)
        : null,
    brandId: payload.brandId,
    newestConversationId: payload.newestConversationId,
    replyCount: payload.replyCount,
  };
}

/** An item that links into one brand, or lists without a link outside it. */
function brandLinkInboxItem<
  A,
  R extends {
    event: { eventKey: string };
    id: string;
    occurredAt: Date;
    readAt: Date | null;
    topic: string;
  },
>(input: {
  activity: A;
  brandSlug: string | undefined;
  orgSlug: string;
  outcome: 'completed' | 'failed';
  path: string;
  row: R;
}) {
  const { activity, brandSlug, orgSlug, outcome, path, row } = input;
  return {
    id: row.id,
    topic: row.topic,
    occurredAt: row.occurredAt,
    readAt: row.readAt,
    outcome,
    severity: getActivityAlertPolicy(row.event.eventKey)?.severity ?? null,
    activity,
    sourceHref: brandSlug ? inboxSourceHref(orgSlug, brandSlug, path) : null,
    sourceLabel: null,
    failure: null,
  };
}

/**
 * Slugs for the given brands, limited to brands the member may open.
 * A brand outside that set is simply missing from the map.
 */
async function loadVisibleBrandSlugs(input: {
  brandIds: string[];
  member: { brands: Array<{ id: string }>; role: { key: string } };
  organizationId: string;
  prisma: PrismaService;
}): Promise<Map<string, string>> {
  const { member, organizationId, prisma } = input;
  const brandIds = [...new Set(input.brandIds)];
  if (brandIds.length === 0) {
    return new Map();
  }
  const assigned = member.brands.map((brand) => brand.id);
  const visibleIds = isHeldToAssignedBrands(member.role.key, assigned.length)
    ? brandIds.filter((id) => assigned.includes(id))
    : brandIds;
  if (visibleIds.length === 0) {
    return new Map();
  }
  const brands = await prisma.brand.findMany({
    where: scopedWhere(organizationId, { id: { in: visibleIds } }),
    select: { id: true, slug: true },
  });
  return new Map(
    brands.flatMap((brand) => (brand.slug ? [[brand.id, brand.slug]] : [])),
  );
}

/**
 * Brand slugs for `social.reply`, breakout-offer and digital-twin rows,
 * limited to brands the member may open.
 * A brand outside that set still lists the item, just without a link.
 */
async function loadInboxBrandSlugs(input: {
  member: { brands: Array<{ id: string }>; role: { key: string } };
  organizationId: string;
  page: Array<{
    event: { eventKey: string; payload: Prisma.JsonValue };
    topic: string;
  }>;
  prisma: PrismaService;
}): Promise<Map<string, string>> {
  const { member, organizationId, page, prisma } = input;
  const brandIds = page.flatMap((row) => {
    const payload =
      readSocialReplyPayload(row.topic, row.event.payload) ??
      readBreakoutRemixPayload(row.topic, row.event.payload) ??
      readAvatarTwinPayload(row.topic, row.event.payload) ??
      readDraftsReadyPayload(row.topic, row.event.payload) ??
      readPostCheckPayload(row.event.eventKey, row.event.payload) ??
      readCollaborationPayload(row.topic, row.event.payload) ??
      readAlertEmailPayload(row.event.payload);
    return payload?.brandId ? [payload.brandId] : [];
  });
  return loadVisibleBrandSlugs({ brandIds, member, organizationId, prisma });
}

type McpApprovalInboxEntry = {
  brandId: string | null;
  /** Slug of the approval's brand, when the member may open that brand. */
  brandSlug: string | undefined;
  isPending: boolean;
  summary: string;
};

/**
 * What each MCP approval alert on the page is about: the approval's one-line
 * summary, whether it still waits on a decision, and the brand it was issued
 * for. An approval that is gone from the page's map renders as unavailable.
 */
async function loadMcpApprovalEntries(input: {
  member: { brands: Array<{ id: string }>; role: { key: string } };
  organizationId: string;
  page: Array<{ event: { sourceId: string; sourceType: string } }>;
  prisma: PrismaService;
  userId: string;
}): Promise<Map<string, McpApprovalInboxEntry>> {
  const { member, organizationId, page, prisma, userId } = input;
  const ids = [
    ...new Set(
      page
        .filter((row) => row.event.sourceType === MCP_APPROVAL_SOURCE_TYPE)
        .map((row) => row.event.sourceId),
    ),
  ];
  if (ids.length === 0) {
    return new Map();
  }
  const approvals = await prisma.mcpApproval.findMany({
    where: scopedWhere(organizationId, { id: { in: ids }, userId }),
    select: { arguments: true, id: true, status: true, toolName: true },
  });
  const entries = approvals.map((approval) => {
    const args = isRecord(approval.arguments) ? approval.arguments : {};
    return {
      brandId: typeof args.brandId === 'string' ? args.brandId : null,
      id: approval.id,
      isPending: approval.status === McpApprovalStatus.PENDING,
      summary: summarizeMcpApproval(approval.toolName, args).slice(0, 300),
    };
  });
  const brandSlugs = await loadVisibleBrandSlugs({
    brandIds: entries.flatMap((entry) =>
      entry.brandId ? [entry.brandId] : [],
    ),
    member,
    organizationId,
    prisma,
  });
  return new Map(
    entries.map(({ id, ...entry }) => [
      id,
      {
        ...entry,
        brandSlug: entry.brandId ? brandSlugs.get(entry.brandId) : undefined,
      },
    ]),
  );
}

/**
 * The bell row for an MCP approval alert. An approval with a brand opens in
 * that brand's queue, one without in the organization's; a decided approval or
 * a brand the member cannot open leaves no link.
 */
function mcpApprovalInboxItem<
  A,
  R extends {
    event: { eventKey: string; sourceId: string };
    id: string;
    occurredAt: Date;
    readAt: Date | null;
    topic: string;
  },
>(input: {
  activity: (A & { value: string | null }) | null;
  approval: McpApprovalInboxEntry | undefined;
  orgSlug: string;
  row: R;
}) {
  const { activity, approval, orgSlug, row } = input;
  const canLink = Boolean(
    approval?.isPending && (!approval.brandId || approval.brandSlug),
  );
  return {
    id: row.id,
    topic: row.topic,
    occurredAt: row.occurredAt,
    readAt: row.readAt,
    outcome: readInboxOutcome(row.event.eventKey),
    severity: getActivityAlertPolicy(row.event.eventKey)?.severity ?? null,
    activity:
      activity && approval
        ? { ...activity, value: approval.summary }
        : activity,
    sourceHref: canLink
      ? inboxSourceHref(
          orgSlug,
          approval?.brandSlug,
          createPublishingApprovalsRoute({
            approval: buildReviewInboxItemId({
              approvalId: row.event.sourceId,
              kind: 'mcp_approval',
            }),
          }),
        )
      : null,
    sourceLabel: approval?.summary ?? null,
    failure: null,
  };
}

/** The bell row for a `social.reply` alert; it links to the newest reply. */
function socialReplyInboxItem<
  A,
  R extends {
    event: { eventKey: string };
    id: string;
    occurredAt: Date;
    readAt: Date | null;
    topic: string;
  },
>(input: {
  activity: A;
  brandSlug: string | undefined;
  orgSlug: string;
  row: R;
  socialReply: SocialReplyInboxPayload;
}) {
  const { activity, brandSlug, orgSlug, row, socialReply } = input;
  return {
    id: row.id,
    topic: row.topic,
    occurredAt: row.occurredAt,
    readAt: row.readAt,
    outcome: 'completed' as const,
    severity: getActivityAlertPolicy(row.event.eventKey)?.severity ?? null,
    activity,
    sourceHref: brandSlug
      ? inboxSourceHref(
          orgSlug,
          brandSlug,
          createMessagesConversationRoute(socialReply.newestConversationId),
        )
      : null,
    sourceLabel: null,
    failure: null,
    socialReply: {
      accountHandle: socialReply.accountHandle,
      replyCount: socialReply.replyCount,
    },
  };
}

/**
 * Items whose link comes from the event payload: social replies, breakout
 * offers and settled digital twins. Other rows return null.
 */
function payloadInboxItem<
  A,
  R extends {
    event: { eventKey: string; payload: Prisma.JsonValue };
    id: string;
    occurredAt: Date;
    readAt: Date | null;
    topic: string;
  },
>(input: {
  activity: A;
  brandSlugs: Map<string, string>;
  orgSlug: string;
  row: R;
}) {
  const { activity, brandSlugs, orgSlug, row } = input;
  const alert = readAlertEmailPayload(row.event.payload);
  if (
    row.event.eventKey === ActivityKey.POST_FAILED &&
    alert?.event === 'post_failed' &&
    alert.postId &&
    alert.brandId
  ) {
    const item = brandLinkInboxItem({
      activity,
      brandSlug: brandSlugs.get(alert.brandId),
      orgSlug,
      outcome: 'failed',
      path: `${APP_ROUTES.PUBLISHING.POSTS}/${encodeURIComponent(alert.postId)}`,
      row,
    });
    return item.sourceHref && alert.headline
      ? {
          ...item,
          failure: {
            title: alert.headline,
            summary: alert.summary,
            recovery: null,
          },
        }
      : item;
  }
  const socialReply = readSocialReplyPayload(row.topic, row.event.payload);
  if (socialReply) {
    const brandSlug = brandSlugs.get(socialReply.brandId);
    return socialReplyInboxItem({
      activity,
      brandSlug,
      orgSlug,
      row,
      socialReply,
    });
  }
  const collaboration = collaborationInboxItem({
    activity,
    brandSlugs,
    orgSlug,
    row,
  });
  if (collaboration) return collaboration;
  const draftsReady = readDraftsReadyPayload(row.topic, row.event.payload);
  if (draftsReady) {
    return brandLinkInboxItem({
      activity,
      brandSlug: brandSlugs.get(draftsReady.brandId),
      orgSlug,
      outcome: 'completed',
      path: createPublishingApprovalsRoute(
        draftsReady.turboRunId ? { run: draftsReady.turboRunId } : undefined,
      ),
      row,
    });
  }
  const postCheck = readPostCheckPayload(row.event.eventKey, row.event.payload);
  if (postCheck) {
    return brandLinkInboxItem({
      activity,
      brandSlug: brandSlugs.get(postCheck.brandId),
      orgSlug,
      outcome: 'failed',
      path: `${APP_ROUTES.PUBLISHING.POSTS}/${encodeURIComponent(postCheck.postId)}`,
      row,
    });
  }
  const remix = readBreakoutRemixPayload(row.topic, row.event.payload);
  const twin = readAvatarTwinPayload(row.topic, row.event.payload);
  const destination = remix ?? twin;
  if (!destination) return null;
  const brandSlug = brandSlugs.get(destination.brandId);
  const item = brandLinkInboxItem({
    activity,
    brandSlug,
    orgSlug,
    outcome: remix ? 'completed' : readInboxOutcome(row.event.eventKey),
    path:
      'twinId' in destination
        ? `${APP_ROUTES.LIBRARY.AVATAR_TWIN}?twinId=${encodeURIComponent(destination.twinId)}`
        : `${APP_ROUTES.ANALYTICS.POSTS}?${destination.remixQuery}`,
    row,
  });
  return remix
    ? { ...item, action: breakoutRepurposeAction(remix, orgSlug, brandSlug) }
    : item;
}

@Traced()
@Injectable()
export class NotificationInboxService {
  constructor(private readonly prisma: PrismaService) {}

  private scope(
    organizationId: string,
    userId: string,
  ): Prisma.NotificationInboxItemWhereInput {
    return {
      organizationId,
      userId,
      isDeleted: false,
      event: { organizationId, isDeleted: false },
      user: { is: { isDeleted: false } },
      organization: {
        isDeleted: false,
        members: {
          some: { organizationId, userId, isActive: true, isDeleted: false },
        },
      },
    };
  }

  private async member(organizationId: string, userId: string) {
    if (!organizationId || !userId)
      throw new ForbiddenException('Active membership required');
    const member = await this.prisma.member.findFirst({
      where: {
        organizationId,
        userId,
        isActive: true,
        isDeleted: false,
        user: { is: { isDeleted: false } },
        organization: { is: { isDeleted: false } },
      },
      select: {
        role: { select: { key: true } },
        brands: {
          where: { organizationId, isDeleted: false },
          select: { id: true },
        },
        organization: { select: { slug: true } },
      },
    });
    if (!member) throw new ForbiddenException('Active membership required');
    return member;
  }

  /**
   * An approval alert asks for a decision, so once the approval is decided,
   * superseded or gone the alert has nothing left to ask: mark it read instead
   * of leaving it unread in the bell.
   */
  private async settleResolvedApprovalAlerts(
    organizationId: string,
    userId: string,
  ) {
    const unread = await this.prisma.notificationInboxItem.findMany({
      where: scopedWhere(organizationId, {
        ...this.scope(organizationId, userId),
        readAt: null,
        event: {
          organizationId,
          isDeleted: false,
          sourceType: MCP_APPROVAL_SOURCE_TYPE,
        },
      }),
      select: {
        event: { select: { sourceId: true, sourceType: true } },
        id: true,
      },
      take: SETTLE_APPROVAL_LIMIT,
    });
    const candidates = unread.filter(
      (item) => item.event.sourceType === MCP_APPROVAL_SOURCE_TYPE,
    );
    if (candidates.length === 0) {
      return;
    }
    const pending = await this.prisma.mcpApproval.findMany({
      where: scopedWhere(organizationId, {
        id: { in: candidates.map((item) => item.event.sourceId) },
        status: McpApprovalStatus.PENDING,
      }),
      select: { id: true },
    });
    const pendingIds = new Set(pending.map((approval) => approval.id));
    const settledIds = candidates
      .filter((item) => !pendingIds.has(item.event.sourceId))
      .map((item) => item.id);
    if (settledIds.length === 0) {
      return;
    }
    await this.prisma.notificationInboxItem.updateMany({
      where: scopedWhere(organizationId, {
        ...this.scope(organizationId, userId),
        readAt: null,
        id: { in: settledIds },
      }),
      data: { readAt: new Date() },
    });
  }

  async count(organizationId: string, userId: string) {
    const member = await this.member(organizationId, userId);
    await this.settleResolvedApprovalAlerts(organizationId, userId);
    // member() above already proved the recipient and organization are active,
    // so the count skips the user, organization and membership joins that
    // scope() repeats for history and mutations.
    const unreadCount = await this.prisma.notificationInboxItem.count({
      where: scopedWhere(organizationId, {
        organizationId,
        userId,
        isDeleted: false,
        readAt: null,
        event: visibleInboxEvent(organizationId, member.role.key),
      }),
    });
    return { id: organizationId, unreadCount };
  }

  async markRead(organizationId: string, userId: string, ids: string[] | null) {
    await this.member(organizationId, userId);
    if (
      ids &&
      (ids.length === 0 ||
        ids.length > 100 ||
        ids.some((id) => typeof id !== 'string' || id.length > 200))
    )
      throw new BadRequestException('Expected 1 to 100 notification IDs');
    await this.prisma.notificationInboxItem.updateMany({
      where: scopedWhere(organizationId, {
        ...this.scope(organizationId, userId),
        readAt: null,
        ...(ids ? { id: { in: ids } } : {}),
      }),
      data: { readAt: new Date() },
    });
    return this.count(organizationId, userId);
  }

  private inboxRows(
    organizationId: string,
    userId: string,
    role: string,
    cursor?: string,
  ) {
    return this.prisma.notificationInboxItem.findMany({
      where: scopedWhere(organizationId, {
        ...this.scope(organizationId, userId),
        event: visibleInboxEvent(organizationId, role),
        ...parseInboxCursor(cursor),
      }),
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: PAGE_LIMIT + 1,
      include: {
        activity: {
          select: {
            action: true,
            brandId: true,
            createdAt: true,
            data: true,
            entityId: true,
            entityModel: true,
            id: true,
            isDeleted: true,
            organizationId: true,
          },
        },
        event: true,
      },
    });
  }

  async list(organizationId: string, userId: string, cursor?: string) {
    const member = await this.member(organizationId, userId);
    await this.settleResolvedApprovalAlerts(organizationId, userId);
    const rows = await this.inboxRows(
      organizationId,
      userId,
      member.role.key,
      cursor,
    );
    const page = await withoutHiddenYoutubeAlerts(
      this.prisma,
      organizationId,
      rows.slice(0, PAGE_LIMIT),
    );
    // The loaders only read, and each needs just the page and the member:
    // none consumes another's result, so they run together instead of one
    // round trip after another.
    const [
      {
        accessibleStrategies,
        sources,
        strategyIdFor: strategyIdFromPayload,
        threads,
      },
      inboxBrandSlugs,
      mcpApprovals,
      marketplaceRequests,
    ] = await Promise.all([
      loadInboxAssociations({
        member,
        organizationId,
        page,
        prisma: this.prisma,
        userId,
      }),
      loadInboxBrandSlugs({
        member,
        organizationId,
        page,
        prisma: this.prisma,
      }),
      loadMcpApprovalEntries({
        member,
        organizationId,
        page,
        prisma: this.prisma,
        userId,
      }),
      loadMarketplaceRequests(
        this.prisma,
        organizationId,
        userId,
        member.role.key,
        page,
      ),
    ]);

    const docs = page.map((row) => {
      if (row.topic === 'marketplace.purchase') {
        return marketplaceInboxItem(
          row,
          marketplaceRequests.get(row.event.sourceId),
          userId,
          member.role.key,
        );
      }
      if (row.event.sourceType === MCP_APPROVAL_SOURCE_TYPE) {
        return mcpApprovalInboxItem({
          activity: readInboxActivity(organizationId, row.activity),
          approval: mcpApprovals.get(row.event.sourceId),
          orgSlug: member.organization.slug,
          row,
        });
      }
      const activity = readInboxActivity(organizationId, row.activity);
      const payloadItem = payloadInboxItem({
        activity,
        brandSlugs: inboxBrandSlugs,
        orgSlug: member.organization.slug,
        row,
      });
      if (payloadItem) return payloadItem;
      const source = sources.get(row.event.sourceId);
      const thread = threads.get(row.event.sourceId);
      const strategyId = thread?.agentStrategyId ?? strategyIdFromPayload(row);
      const strategy = strategyId
        ? accessibleStrategies.get(strategyId)
        : undefined;
      const ingredient = source?.ingredients?.[0];
      const isVisibleWorkflow =
        Boolean(source?.workflow.brand) &&
        !hasSystemWorkflowMetadata(source?.workflow.metadata ?? null);
      const isCreditPause =
        row.event.eventKey === ActivityKey.AGENT_PAUSED_LOW_CREDITS;
      const path = isCreditPause
        ? APP_ROUTES.SETTINGS.CREDITS
        : strategy
          ? `${APP_ROUTES.AUTOMATION.AGENTS}/${encodeURIComponent(strategy.id)}`
          : ingredient
            ? createLibraryAssetRoute(ingredient.category, ingredient.id)
            : thread
              ? `${APP_ROUTES.AGENT.ROOT}/${encodeURIComponent(thread.id)}`
              : isVisibleWorkflow && source
                ? `${APP_ROUTES.AUTOMATION.WORKFLOWS}/${encodeURIComponent(source.workflowId)}?execution=${encodeURIComponent(source.id)}`
                : APP_ROUTES.WORKSPACE.ACTIVITY;
      const brandSlug = isCreditPause
        ? undefined
        : strategy
          ? strategy.brand?.slug
          : (ingredient?.brand?.slug ??
            thread?.brand?.slug ??
            source?.workflow.brand?.slug);
      return {
        id: row.id,
        topic: row.topic,
        occurredAt: row.occurredAt,
        readAt: row.readAt,
        outcome: readInboxOutcome(row.event.eventKey),
        severity: getActivityAlertPolicy(row.event.eventKey)?.severity ?? null,
        activity,
        sourceHref:
          row.event.sourceType === 'provider_credit'
            ? APP_ROUTES.ADMIN.ECONOMICS.COSTS
            : inboxSourceHref(member.organization.slug, brandSlug, path),
        sourceLabel:
          strategy?.label?.slice(0, 300) ??
          thread?.title?.slice(0, 300) ??
          (isVisibleWorkflow
            ? (source?.workflow.label?.slice(0, 300) ?? null)
            : null),
        failure: readInboxFailure(row.topic, row.event.payload),
      };
    });
    const last = rows.slice(0, PAGE_LIMIT).at(-1);
    const hasMore = rows.length > PAGE_LIMIT;
    return {
      docs: docs.filter((doc) => doc !== null),
      hasMore,
      limit: PAGE_LIMIT,
      nextCursor:
        hasMore && last ? `${last.occurredAt.toISOString()}|${last.id}` : null,
    };
  }
}

async function loadInboxAssociations<
  T extends {
    event: {
      payload: Prisma.JsonValue;
      sourceId: string;
      sourceType: string;
    };
    topic: string;
  },
>(input: {
  member: {
    brands: Array<{ id: string }>;
    role: { key: string };
  };
  organizationId: string;
  page: T[];
  prisma: PrismaService;
  userId: string;
}) {
  const { member, organizationId, page, prisma, userId } = input;
  const restrictToAssignedBrands = isHeldToAssignedBrands(
    member.role.key,
    member.brands.length,
  );
  const sourceAccessWhere = {
    organizationId,
    isDeleted: false,
    userId,
    OR: [
      { brandId: null },
      {
        brand: {
          is: {
            organizationId,
            isDeleted: false,
            ...(restrictToAssignedBrands
              ? { id: { in: member.brands.map((brand) => brand.id) } }
              : {}),
          },
        },
      },
    ],
  } satisfies Prisma.WorkflowWhereInput & Prisma.AgentThreadWhereInput;
  const runIds = [
    ...new Set(
      page
        .filter((row) =>
          ['agent_run', 'workflow_execution'].includes(row.event.sourceType),
        )
        .map((row) => row.event.sourceId),
    ),
  ];
  const executions = await prisma.workflowExecution.findMany({
    where: {
      organizationId,
      isDeleted: false,
      id: { in: runIds },
      OR: [
        { userId },
        {
          workflow: {
            is: { userId, organizationId, isDeleted: false },
          },
        },
      ],
      workflow: {
        is: {
          organizationId,
          isDeleted: false,
          OR: sourceAccessWhere.OR,
        },
      },
    },
    select: {
      id: true,
      workflowId: true,
      workflow: {
        select: {
          label: true,
          metadata: true,
          brand: { select: { slug: true } },
        },
      },
      ingredients: {
        where: {
          organizationId,
          isDeleted: false,
          ...(restrictToAssignedBrands
            ? {
                OR: [
                  { brandId: null },
                  {
                    brandId: {
                      in: member.brands.map((brand) => brand.id),
                    },
                  },
                ],
              }
            : {}),
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          category: true,
          brand: { select: { slug: true } },
        },
        take: 1,
      },
    },
  });
  const sources = new Map(executions.map((source) => [source.id, source]));
  const threadEvents = await prisma.agentThreadEvent.findMany({
    where: {
      organizationId,
      isDeleted: false,
      runId: { in: runIds },
      thread: { is: sourceAccessWhere },
    },
    select: {
      runId: true,
      thread: {
        select: {
          id: true,
          title: true,
          agentStrategyId: true,
          brand: { select: { slug: true } },
        },
      },
    },
    orderBy: { sequence: 'desc' },
  });
  const threads = new Map<string, (typeof threadEvents)[number]['thread']>();
  for (const event of threadEvents) {
    const runId = event.runId;
    if (!runId || threads.has(runId)) {
      continue;
    }
    threads.set(runId, event.thread);
  }

  const strategyIdFromPayload = (
    row: (typeof page)[number],
  ): string | undefined => {
    const payload = row.event.payload;
    return row.topic === 'agent.status' &&
      ['agent_run', 'agent_strategy'].includes(row.event.sourceType) &&
      payload &&
      typeof payload === 'object' &&
      !Array.isArray(payload) &&
      typeof payload.strategyId === 'string' &&
      (row.event.sourceType !== 'agent_strategy' ||
        payload.strategyId === row.event.sourceId)
      ? payload.strategyId
      : undefined;
  };
  const strategyIds = [
    ...new Set(
      [
        ...page.map(strategyIdFromPayload),
        ...[...threads.values()].map((thread) => thread.agentStrategyId),
      ].filter((id): id is string => typeof id === 'string' && id.length > 0),
    ),
  ];
  const reviewStrategyIds = page
    .filter(
      (row) =>
        row.topic === 'agent.status' &&
        row.event.sourceType === 'agent_strategy',
    )
    .map(strategyIdFromPayload)
    .filter((id): id is string => Boolean(id));
  const strategies = strategyIds.length
    ? await prisma.agentStrategy.findMany({
        where: {
          ...sourceAccessWhere,
          userId: undefined,
          id: { in: strategyIds },
          AND: [{ OR: [{ userId }, { id: { in: reviewStrategyIds } }] }],
        },
        select: { id: true, label: true, brand: { select: { slug: true } } },
      })
    : [];
  const accessibleStrategies = new Map(
    strategies.map((strategy) => [strategy.id, strategy]),
  );
  return {
    accessibleStrategies,
    sources,
    strategyIdFor: strategyIdFromPayload,
    threads,
  };
}
