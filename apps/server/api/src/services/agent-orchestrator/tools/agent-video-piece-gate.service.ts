import { StoryboardRunsService } from '@api/collections/content-runs/services/storyboard-runs.service';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import { CacheService } from '@api/services/cache/cache.service';
import { isBriefId } from '@genfeedai/contracts/constants';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Clips made this close together in one conversation belong to one piece. */
export const VIDEO_PIECE_WINDOW_SECONDS = 60 * 60;
/** How recently a plan was approved for it to cover the clips that follow. */
const APPROVED_PLAN_WINDOW_MS = 24 * 60 * 60 * 1000;
const CACHE_NAMESPACE = 'agent-video-piece';

export const VIDEO_PIECE_REFUSAL =
  'This is a further clip of a video made of more than one clip, and it has no approved shot plan. Plan it first: call generate_media(action=plan_video) to draft the shots, show the plan, and render it with generate_media(action=start_video) once the person approves it. A single continuous take is a plan with shotCount 1. If this clip is a version of a brief, pass that brief id as briefId. If the person asked for a separate video, unrelated to the earlier clips, pass isSeparateVideo true.';

/**
 * Server gate for a multi-clip video (#12700). The agent and MCP `generate`
 * call makes one clip; a second clip of the same piece needs an approved shot
 * plan from `plan_video`, so the person agrees the shots before credits are
 * spent on them. The first clip and the versions of one brief stay ungated, and
 * so do system runs (workflows and strategies), which have no conversation.
 *
 * A piece is the clips one conversation (or, without a thread, one member and
 * brand) asks for within an hour. Edits of one source video count as their own
 * piece, per source. A video the caller declares separate passes, and is still
 * counted: a further clip of it needs a plan like any other. The count lives in the cache and the gate
 * fails open when the cache is down: a missing counter never blocks a clip.
 */
@Traced()
@Injectable()
export class AgentVideoPieceGateService {
  constructor(
    private readonly cacheService: CacheService,
    private readonly runs: StoryboardRunsService,
    private readonly moduleAccess: OrganizationModuleAccessService,
    private readonly logger: LoggerService,
  ) {}

  /** The refusal for a further clip with no approved plan, or null to go on. */
  async refusal(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult | null> {
    const key = this.pieceKey(params, ctx);
    if (!key || params.isSeparateVideo === true) return null;
    const clips = (await this.cacheService.get<number>(key)) ?? 0;
    if (clips < 1) return null;
    if (
      !(await this.moduleAccess.canStartWork(ctx.organizationId, 'storyboard'))
    ) {
      return null;
    }
    if (await this.hasApprovedPlan(params, ctx)) return null;
    return { creditsUsed: 0, error: VIDEO_PIECE_REFUSAL, success: false };
  }

  /** Counts a clip that was started, so the next one is a further clip. */
  async record(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<void> {
    const key = this.pieceKey(params, ctx);
    if (!key) return;
    await this.cacheService.incrWithExpire(key, VIDEO_PIECE_WINDOW_SECONDS);
  }

  private pieceKey(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): string | null {
    if (isBriefId(params.briefId)) return null;
    if (ctx.runId || ctx.strategyId || ctx.isProactive) return null;
    // An edit is a version of its source clip, so the first edit of a source
    // is ungated, but a further edit of the same source counts like a further
    // clip and needs an approved plan.
    const sourceVideoId = readOptionalString(params.sourceVideoId);
    return this.cacheService.generateKey(
      CACHE_NAMESPACE,
      ctx.organizationId,
      this.brandOf(params, ctx) ?? 'none',
      ctx.threadId ?? ctx.userId,
      ...(sourceVideoId ? [`edit:${sourceVideoId}`] : []),
    );
  }

  private brandOf(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): string | undefined {
    return (
      readOptionalString(params.brandId) ??
      ctx.validatedScope?.brandId ??
      ctx.brandId
    );
  }

  private async hasApprovedPlan(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<boolean> {
    const brandId = this.brandOf(params, ctx);
    if (!brandId) return false;
    try {
      const runs = await this.runs.list(ctx.organizationId, brandId, {
        limit: 10,
      });
      const since = Date.now() - APPROVED_PLAN_WINDOW_MS;
      return runs.some(
        (run) =>
          run.approvalState === 'approved' &&
          Date.parse(run.updatedAt) >= since,
      );
    } catch (error: unknown) {
      this.logger.warn('Video piece gate could not read shot plans', {
        error: error instanceof Error ? error.message : String(error),
        organizationId: ctx.organizationId,
      });
      return false;
    }
  }
}
