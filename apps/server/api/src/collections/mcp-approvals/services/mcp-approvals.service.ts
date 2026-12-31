import {
  isYoutubeHiddenFrom,
  YoutubeAppOnlyException,
} from '@api/action-origin/youtube-app-only.policy';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { CreateMcpApprovalDto } from '@api/collections/mcp-approvals/dto/create-mcp-approval.dto';
import { UpdateMcpApprovalDto } from '@api/collections/mcp-approvals/dto/update-mcp-approval.dto';
import {
  approvalGenerationQuote,
  hasApprovalPricing,
} from '@api/collections/mcp-approvals/schemas/mcp-approval-pricing.schema';
import { McpApprovalPricingService } from '@api/collections/mcp-approvals/services/mcp-approval-pricing.service';
import { isHiddenYoutubeCall } from '@api/collections/mcp-approvals/utils/hidden-youtube-approval.util';
import { expireStaleMcpApprovals } from '@api/collections/mcp-approvals/utils/mcp-approval-expiry.util';
import { releaseCredentialIds } from '@api/collections/review-inbox/utils/scheduled-release-summary.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import {
  type ApiKeyPublishingContext,
  assertApiKeyAgentPublishingScope,
  assertApiKeyPublishingScope,
  isPublishingMcpApprovalTool,
} from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { assertMcpAccessModeAllowsTool } from '@api/helpers/utils/auth/mcp-access-mode.util';
import {
  type BrandLinkScope,
  findBrandLinkScope,
} from '@api/helpers/utils/brand-link-scope/brand-link-scope.util';
import {
  buildPaginatedResult,
  type PaginatedResult,
} from '@api/helpers/utils/paginated-result/paginated-result.util';
import { getActionOriginContext, scopedWhere } from '@api/index';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import { getToolByName } from '@genfeedai/actions';
import { buildLogicalWriteKey } from '@genfeedai/actions/server';
import { ActivityKey, ActivitySource, MemberRole } from '@genfeedai/contracts';
import { MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT } from '@genfeedai/contracts/interfaces';
import {
  type McpApproval,
  McpApprovalStatus,
  Prisma,
  toPrismaJson,
} from '@genfeedai/prisma';
import {
  isRecord,
  readNonBlankStringOrNull as readString,
} from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';

/**
 * Hard ceiling on concurrently-PENDING approvals per organization. Caps the
 * blast radius of a buggy or hostile MCP client that queues write tools in a
 * loop — once an org has this many unresolved approvals, new requests are
 * rejected until some are approved/declined.
 */
const MAX_PENDING_APPROVALS_PER_ORG = 100;
/**
 * How long a run approval still answers `isRecentRunIncluded`: the window in
 * which a release keyed by its content is deduplicated too (#13003).
 */
export const MCP_APPROVAL_RECENT_RUN_WINDOW_MS = 10 * 60 * 1000;

@Traced()
@Injectable()
export class McpApprovalsService extends BaseService<
  McpApproval,
  CreateMcpApprovalDto,
  UpdateMcpApprovalDto
> {
  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
    private readonly activityRecorder: ActivityRecorderService,
    @Optional() private readonly brandAccess?: BrandAccessService,
    @Optional() private readonly pricing?: McpApprovalPricingService,
  ) {
    super(prisma, 'mcpApproval', logger);
  }

  /**
   * Refuses an outside caller a request that names a YouTube target, by its
   * platform or by a YouTube credential, before anything is stored.
   */
  private async assertNoHiddenYoutubeTarget(
    organizationId: string,
    args: unknown,
    client: Pick<Prisma.TransactionClient, 'credential'> = this.prisma,
  ): Promise<void> {
    if (await isHiddenYoutubeCall(client, organizationId, args)) {
      throw new YoutubeAppOnlyException();
    }
  }

  async createPending(
    organizationId: string,
    userId: string,
    toolName: string,
    requestedArgs: Record<string, unknown>,
    options?: {
      /**
       * Return an approval of this exact call that ran within
       * `MCP_APPROVAL_RECENT_RUN_WINDOW_MS` instead of opening a new one: the
       * MCP server asks this before it runs a confirmation that follows a
       * scheduling review card, which may have run already (#13003).
       */
      isRecentRunIncluded?: boolean;
      threadId?: string;
      scope?: { brandId?: string; contextVersion: number };
      generationContext?: Pick<
        ToolExecutionContext,
        | 'generationSettings'
        | 'generationModelOverride'
        | 'generationPriority'
        | 'attachmentUrls'
      >;
    },
  ): Promise<McpApproval> {
    // Only an Approve records the posts left out of a batch (#13003): a call
    // that names them itself would schedule fewer posts than its card shows.
    const args = Object.fromEntries(
      Object.entries(requestedArgs).filter(
        ([key]) => key !== MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT,
      ),
    );
    // YouTube stays in the app: an outside caller gets no approval to wait on.
    await this.assertNoHiddenYoutubeTarget(organizationId, args);
    // An abandoned request is closed before it can match this call or count
    // toward the cap.
    await expireStaleMcpApprovals(this.prisma.mcpApproval, organizationId);
    const needsGenerationQuote =
      toolName === 'generate' &&
      (args.type === 'image' ||
        args.type === 'video' ||
        args.type === 'avatar');
    const idempotencyKey = buildLogicalWriteKey({
      arguments: args,
      organizationId,
      threadId: options?.threadId,
      scope: options?.scope,
      toolName,
      userId,
    });
    if (options?.isRecentRunIncluded) {
      const recentRun = (await this.delegate.findFirst({
        where: scopedWhere(organizationId, {
          executedAt: {
            gte: new Date(Date.now() - MCP_APPROVAL_RECENT_RUN_WINDOW_MS),
          },
          idempotencyKey,
          status: McpApprovalStatus.APPROVED,
        }),
        orderBy: { executedAt: 'desc' },
      })) as McpApproval | null;
      if (recentRun) return recentRun;
    }
    const existing = (await this.delegate.findFirst({
      where: scopedWhere(organizationId, {
        // An executed approval has done its work: a later identical call is a
        // new request that needs its own consent, not a replay of this one.
        executedAt: null,
        idempotencyKey,
        status: {
          in: [McpApprovalStatus.APPROVED, McpApprovalStatus.PENDING],
        },
      }),
      orderBy: { createdAt: 'desc' },
    })) as McpApproval | null;
    if (existing) {
      if (
        needsGenerationQuote &&
        !hasApprovalPricing(args.type, existing.pricingQuote)
      ) {
        throw new BadRequestException(
          'This generation approval has no verified quote. Decline it and request fresh consent with a supported model and complete settings.',
        );
      }
      return existing;
    }

    if (needsGenerationQuote && !this.pricing) {
      throw new BadRequestException(
        'Model-specific approval pricing is unavailable.',
      );
    }
    const pricingQuote = await this.pricing?.prepare(toolName, args, {
      ...options?.generationContext,
      organizationId,
      userId,
    });
    let approval: McpApproval;
    try {
      approval = await this.createWithinPendingCap(organizationId, {
        arguments: toPrismaJson(args),
        idempotencyKey,
        organizationId,
        status: McpApprovalStatus.PENDING,
        toolName,
        userId,
        ...(pricingQuote ? { pricingQuote: toPrismaJson(pricingQuote) } : {}),
      });
    } catch (error: unknown) {
      if (
        error !== null &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        const concurrent = await this.findActiveByIdempotencyKey(
          organizationId,
          idempotencyKey,
        );
        if (concurrent) {
          if (
            needsGenerationQuote &&
            !hasApprovalPricing(args.type, concurrent.pricingQuote)
          ) {
            throw new BadRequestException(
              'The concurrent generation approval has no verified quote. Request fresh consent.',
            );
          }
          return concurrent;
        }
      }
      throw error;
    }

    await this.notifyRequested(approval);
    return approval;
  }

  /**
   * Counts and creates as one step per organization, so requests that arrive
   * together cannot all see room for one more.
   */
  private createWithinPendingCap(
    organizationId: string,
    data: Prisma.McpApprovalUncheckedCreateInput,
  ): Promise<McpApproval> {
    return this.prisma.$transaction(async (transaction) => {
      // sql-risk-audit: ignore raw-sql-review -- advisory lock only: no table or tenant data is read or written.
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mcp-approvals:${organizationId}`}, 0))`;
      const pendingCount = await transaction.mcpApproval.count({
        where: {
          isDeleted: false,
          organizationId,
          status: McpApprovalStatus.PENDING,
        },
      });
      if (pendingCount >= MAX_PENDING_APPROVALS_PER_ORG) {
        throw new BadRequestException(
          `Organization has reached the maximum of ${MAX_PENDING_APPROVALS_PER_ORG} pending MCP approvals. Resolve existing requests before queueing more.`,
        );
      }
      return await transaction.mcpApproval.create({ data });
    });
  }

  /** The alert policy puts the request in the requester's bell. */
  private async notifyRequested(approval: McpApproval): Promise<void> {
    const { organizationId, toolName, userId } = approval;
    try {
      await this.activityRecorder.record({
        alert: {
          deduplicationKey: `${ActivityKey.MCP_APPROVAL_REQUESTED}/${approval.id}`,
          source: { id: approval.id, type: 'mcp_approval' },
        },
        data: { approvalId: approval.id, toolName },
        entityId: approval.id,
        entityModel: 'McpApproval',
        key: ActivityKey.MCP_APPROVAL_REQUESTED,
        organizationId,
        source: ActivitySource.MCP_APPROVAL,
        userId,
        value: toolName,
      });
    } catch (error: unknown) {
      this.logger?.error('Failed to publish MCP approval notification', {
        approvalId: approval.id,
        error: (error as Error)?.message,
      });
    }
  }

  /** Replace a pending consent identity without approving or executing it.
   * The caller holds the thread lock and patches its cards in this transaction.
   * Invalidating the old ID prevents stale clients from approving the renewal.
   */
  async replacePending(
    approval: McpApproval,
    transaction: Prisma.TransactionClient,
  ): Promise<McpApproval> {
    const { count } = await transaction.mcpApproval.updateMany({
      where: scopedWhere(approval.organizationId, {
        id: approval.id,
        userId: approval.userId,
        toolName: approval.toolName,
        idempotencyKey: approval.idempotencyKey,
        arguments: { equals: toPrismaJson(approval.arguments) },
        status: McpApprovalStatus.PENDING,
      }),
      data: {
        status: McpApprovalStatus.DECLINED,
        resolvedAt: new Date(),
        result: { reason: 'superseded_by_fresh_preview' },
      },
    });
    if (count !== 1) throw new BadRequestException('Approval already resolved');
    // Pending count is unchanged, and the active-key uniqueness fence applies.
    return (await transaction.mcpApproval.create({
      data: {
        arguments: toPrismaJson(approval.arguments),
        ...(approval.pricingQuote
          ? { pricingQuote: toPrismaJson(approval.pricingQuote) }
          : {}),
        idempotencyKey: approval.idempotencyKey,
        organizationId: approval.organizationId,
        userId: approval.userId,
        toolName: approval.toolName,
        status: McpApprovalStatus.PENDING,
      },
    })) as McpApproval;
  }

  /**
   * Which approvals somebody may read. They hold what was asked and what came
   * out of it, so a member reads the ones they made. Owners and admins read
   * them all, as they decide on them; their keys do too, unless a key is held
   * to certain brands.
   */
  private async readableBy(
    organizationId: string,
    user: AuthenticatedUser,
  ): Promise<{ userId?: string }> {
    const userId = user.userId || user.id;
    if (!userId) throw new ForbiddenException();
    if (getIsSuperAdmin(user)) return {};
    if (user.allowedBrandIds) return { userId };
    const reviewer = await this.prisma.member.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, {
        isActive: true,
        role: {
          is: {
            isDeleted: false,
            key: { in: [MemberRole.OWNER, MemberRole.ADMIN] },
          },
        },
        userId,
      }),
    });
    return reviewer ? {} : { userId };
  }

  async findReadable(
    id: string,
    organizationId: string,
    user: AuthenticatedUser,
  ): Promise<McpApproval> {
    const approval = await this.findOne(
      scopedWhere(organizationId, {
        ...(await this.readableBy(organizationId, user)),
        id,
      }),
    );
    if (!approval) throw new NotFoundException('MCP approval');
    return approval;
  }

  async findPageReadable(
    organizationId: string,
    user: AuthenticatedUser,
    options: { limit: number; page: number; status?: McpApprovalStatus },
  ): Promise<PaginatedResult<McpApproval>> {
    const { limit, page, status } = options;
    const where = scopedWhere(organizationId, {
      ...(await this.readableBy(organizationId, user)),
      ...(status ? { status } : {}),
    });
    const [docs, totalDocs] = await Promise.all([
      this.delegate.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
        where,
      }),
      this.delegate.count({ where }),
    ]);

    return buildPaginatedResult(docs as McpApproval[], totalDocs, page, limit);
  }

  async findStatusForActor(
    id: string,
    user: AuthenticatedUser,
  ): Promise<McpApproval> {
    const userId = user.userId || user.id;
    const { organizationId } = resolveTenantReadScope(user);
    if (!userId || !organizationId || !this.brandAccess)
      throw new ForbiddenException();
    const approval = (await this.delegate.findFirst({
      where: scopedWhere(organizationId, { id, userId }),
    })) as McpApproval | null;
    if (!approval) throw new NotFoundException('MCP approval');

    const tool = getToolByName(approval.toolName);
    if (!tool?.surfaces.mcp) throw new NotFoundException('MCP approval');
    assertMcpAccessModeAllowsTool(user, approval.toolName, 'mcp');
    const args = isRecord(approval.arguments) ? approval.arguments : {};
    assertApiKeyAgentPublishingScope(user, approval.toolName, args);
    const actor = { ...user, organizationId, userId };
    const { role } = await this.brandAccess.resolve(actor);
    if (
      (tool.requiredRole === 'admin' &&
        role !== MemberRole.OWNER &&
        role !== MemberRole.ADMIN) ||
      (tool.requiredRole === 'superadmin' && !getIsSuperAdmin(user))
    )
      throw new ForbiddenException();
    const approvalBrand =
      typeof args.brandId === 'string' ? args.brandId : undefined;
    // An API key carries no brand restriction: `user.brandId` on a key
    // request is the ambient default (the key's default brand, else any brand
    // in the organization), not a grant. Only the brand the approval was
    // issued for is checked, against the actor's real brand access.
    // A publishing approval with no brand binding cannot be tied to a brand
    // the key owner may act on, so a key never sees it as approved.
    if (
      user.isApiKey &&
      !approvalBrand &&
      isPublishingMcpApprovalTool(approval.toolName)
    ) {
      throw new ForbiddenException('Approval is not bound to a brand');
    }
    const brandIds = user.isApiKey
      ? [approvalBrand]
      : [user.brandId, approvalBrand];
    for (const brandId of new Set(
      brandIds.filter((brandId): brandId is string => Boolean(brandId)),
    )) {
      await this.brandAccess.assert(actor, brandId);
    }
    return approval;
  }

  async findPricingForActor(id: string, user: AuthenticatedUser) {
    const approval = await this.findStatusForActor(id, user);
    const quote = approvalGenerationQuote(approval.pricingQuote);
    return {
      id: approval.id,
      ...(quote?.pricingSummary
        ? { pricingSummary: quote.pricingSummary }
        : {}),
      estimatedCredits: quote?.estimatedCredits ?? quote?.credits ?? null,
      ...(quote?.maximumCredits !== undefined
        ? {
            maximumCredits: quote.maximumCredits,
          }
        : {}),
      modelKey: quote?.modelKey ?? null,
      quoteStatus: quote ? 'available' : 'unavailable',
    };
  }

  async resolve(
    id: string,
    organizationId: string,
    decision: 'approve' | 'decline',
    result?: Record<string, unknown>,
    apiKeyContext?: ApiKeyPublishingContext,
    transaction?: Prisma.TransactionClient,
    /** Batch posts the requester left out on the review card (#13003). */
    excludedIndexes?: readonly number[],
  ): Promise<McpApproval> {
    const delegate = transaction?.mcpApproval ?? this.delegate;
    const findOwned = async () => {
      if (!transaction) return this.findOneWithOrganization(id, organizationId);
      const approval = await delegate.findFirst({
        where: scopedWhere(organizationId, { id }),
      });
      if (!approval) {
        throw new NotFoundException(`${this.constructor.name} not found`);
      }
      return approval;
    };
    if (isYoutubeHiddenFrom()) {
      const requested = await findOwned();
      await this.assertNoHiddenYoutubeTarget(
        organizationId,
        requested.arguments,
        transaction,
      );
    }
    // Recorded in the same update as the Approve, so every later run of the
    // approval schedules only the posts the requester kept.
    let approvedArguments: Record<string, unknown> | undefined;
    if (decision === 'approve') {
      const approval = await findOwned();
      if (isPublishingMcpApprovalTool(approval.toolName)) {
        assertApiKeyPublishingScope(apiKeyContext ?? {}, 'approve');
      }
      if (excludedIndexes?.length) {
        approvedArguments = {
          ...(isRecord(approval.arguments) ? approval.arguments : {}),
          [MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT]: [...excludedIndexes].sort(
            (a, b) => a - b,
          ),
        };
      }
    }

    const status =
      decision === 'approve'
        ? McpApprovalStatus.APPROVED
        : McpApprovalStatus.DECLINED;

    // The surface that decided (review inbox, or an answer in an MCP client)
    // and the member who decided, for the approval's audit trail (#9647).
    const decidedBy = getActionOriginContext();

    // Atomic claim: the PENDING status is part of the WHERE clause, so the
    // transition itself is the concurrency fence. Two callers racing to resolve
    // the same approval cannot both succeed — whoever flips PENDING first wins,
    // and the loser's updateMany matches 0 rows. This is what lets the MCP layer
    // safely gate tool execution on a successful resolve (no double-execution).
    const { count } = await delegate.updateMany({
      where: scopedWhere(organizationId, {
        id,
        status: McpApprovalStatus.PENDING,
      }),
      data: {
        status,
        resolvedAt: new Date(),
        resolvedOrigin: decidedBy.origin,
        ...(decidedBy.actorUserId && {
          resolvedByUserId: decidedBy.actorUserId,
        }),
        ...(result !== undefined && { result: toPrismaJson(result) }),
        ...(approvedArguments && {
          arguments: toPrismaJson(approvedArguments),
        }),
      },
    });

    if (count === 0) {
      // Either the approval does not exist / is cross-org, or it was already
      // resolved by a concurrent caller. Distinguish the two for a clear error.
      await findOwned();

      throw new BadRequestException('Approval already resolved');
    }

    return (await delegate.findFirst({
      where: scopedWhere(organizationId, { id }),
    })) as McpApproval;
  }

  async claimExecution(id: string, organizationId: string): Promise<boolean> {
    const { count } = await this.delegate.updateMany({
      where: scopedWhere(organizationId, {
        id,
        status: McpApprovalStatus.APPROVED,
        executionClaimedAt: null,
        result: { equals: Prisma.DbNull },
      }),
      data: { executionClaimedAt: new Date() },
    });
    return count === 1;
  }

  /**
   * Takes over an approved action whose run stopped before it recorded a
   * result: the claim is older than `staleBefore`, or the approval was never
   * claimed and was approved before it. A run still inside its window is left
   * alone, so two runs never hold the claim at once.
   */
  async reclaimStaleExecution(
    id: string,
    organizationId: string,
    staleBefore: Date,
  ): Promise<boolean> {
    const { count } = await this.delegate.updateMany({
      where: scopedWhere(organizationId, {
        id,
        status: McpApprovalStatus.APPROVED,
        result: { equals: Prisma.DbNull },
        OR: [
          { executionClaimedAt: { lt: staleBefore } },
          { executionClaimedAt: null, resolvedAt: { lt: staleBefore } },
        ],
      }),
      data: { executionClaimedAt: new Date() },
    });
    return count === 1;
  }

  /**
   * Claim an approved action for its one execution on behalf of the caller.
   * The requester redeems an approval a reviewer granted in the app; an owner
   * or admin redeems one they approved over MCP. Anyone else is refused.
   */
  async claimExecutionForActor(
    id: string,
    organizationId: string,
    userId: string,
    isReviewer: boolean,
  ): Promise<boolean> {
    const approval = await this.findOwned(id, organizationId);
    if (!isReviewer && approval.userId !== userId) {
      throw new ForbiddenException(
        'Only the requester or an organization owner or admin can run this approval',
      );
    }
    return this.claimExecution(id, organizationId);
  }

  async attachResult(
    id: string,
    organizationId: string,
    result: Record<string, unknown>,
  ): Promise<void> {
    await this.delegate.updateMany({
      where: scopedWhere(organizationId, {
        id,
        status: McpApprovalStatus.APPROVED,
        result: { equals: Prisma.DbNull },
      }),
      data: { executedAt: new Date(), result },
    });
  }

  /**
   * Record the outcome of an execution the caller ran. The same actors who may
   * claim an approval may record its outcome: an owner or admin, or the
   * requester redeeming one a reviewer granted in the app. A requester may only
   * write the outcome of a run that was actually claimed.
   */
  async attachResultForActor(
    id: string,
    organizationId: string,
    userId: string,
    isReviewer: boolean,
    result: Record<string, unknown>,
  ): Promise<void> {
    const approval = await this.findOwned(id, organizationId);
    if (isReviewer) {
      await this.attachResult(id, organizationId, result);
      return;
    }
    if (approval.userId !== userId) {
      throw new ForbiddenException(
        'Only the requester or an organization owner or admin can record this result',
      );
    }
    await this.delegate.updateMany({
      where: scopedWhere(organizationId, {
        id,
        status: McpApprovalStatus.APPROVED,
        executionClaimedAt: { not: null },
        result: { equals: Prisma.DbNull },
      }),
      data: { executedAt: new Date(), result },
    });
  }

  async findOwned(id: string, organizationId: string): Promise<McpApproval> {
    return this.findOneWithOrganization(id, organizationId);
  }

  /**
   * Slugs the web app needs to open this approval: its organization, and the
   * brand that owns the request when it belongs to the same organization. A
   * call that concerns no brand resolves to an organization-level link.
   */
  async findLinkScope(
    approval: Pick<McpApproval, 'arguments' | 'organizationId'>,
  ): Promise<BrandLinkScope> {
    return findBrandLinkScope(
      this.prisma,
      approval.organizationId,
      await this.findOwningBrandId(approval),
    );
  }

  /**
   * The brand a call names, or else the one its release goes out under: the
   * brand of the release, of its channel account, or of the existing release
   * the call changes. The Approvals queue names the brand the same way.
   */
  private async findOwningBrandId({
    arguments: requested,
    organizationId,
  }: Pick<McpApproval, 'arguments' | 'organizationId'>): Promise<
    string | null
  > {
    const args = isRecord(requested) ? requested : {};
    // A batch names its brand on its first release.
    const release = Array.isArray(args.releases)
      ? args.releases[0]
      : args.release;
    const named =
      readString(args.brandId) ??
      (isRecord(release) ? readString(release.brandId) : null);
    if (named) return named;
    const credentialIds = releaseCredentialIds(release);
    if (credentialIds.length > 0) {
      const credential = await this.prisma.credential.findFirst({
        select: { brandId: true },
        where: scopedWhere(organizationId, {
          brandId: { not: null },
          id: { in: credentialIds },
        }),
      });
      return credential?.brandId ?? null;
    }
    const releaseId = readString(args.releaseId);
    if (!releaseId) return null;
    const existing = await this.prisma.postGroup.findFirst({
      select: { brandId: true },
      where: scopedWhere(organizationId, { id: releaseId }),
    });
    return existing?.brandId ?? null;
  }

  async findActiveByIdempotencyKey(
    organizationId: string,
    idempotencyKey: string,
  ): Promise<McpApproval | null> {
    return (await this.delegate.findFirst({
      where: scopedWhere(organizationId, {
        // An executed approval has done its work: a later identical call is a
        // new request that needs its own consent, not a replay of this one.
        executedAt: null,
        idempotencyKey,
        status: {
          in: [McpApprovalStatus.APPROVED, McpApprovalStatus.PENDING],
        },
      }),
      orderBy: { createdAt: 'desc' },
    })) as McpApproval | null;
  }
}
