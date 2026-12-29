import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { PostRepurposeService } from '@api/collections/posts/services/post-repurpose.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import {
  SourcePostLibraryService,
  SourcePostMediaPendingError,
} from '@api/collections/source-posts/services/source-post-library.service';
import { AgentScopeContextService } from '@api/index';
import { authorizeSourceDraft } from '@api/services/agent-orchestrator/tools/agent-publish-mcp-draft-only.util';
import { readRepurposeErrorDetail } from '@api/services/agent-orchestrator/tools/agent-repurpose-error.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import { AgentTranslatePostToolHandler } from '@api/services/agent-orchestrator/tools/agent-translate-post-tool-handler.service';
import {
  ActivitySource,
  PostRepurposeMode,
  PostStatus,
  parsePlatform,
} from '@genfeedai/contracts';
import { TURBO_RUN_CAPTION_BASE_CREDITS } from '@genfeedai/contracts/constants';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

/**
 * The `repurpose_post` agent tool: turns a Genfeed post, or a post the brand's
 * own account published outside Genfeed, into a draft for another channel.
 * Also passes `translate_post` on, the other tool that drafts from a post.
 * Reached through `AgentPublishToolHandler`.
 */
@Traced()
@Injectable()
export class AgentRepurposeToolHandler {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly postsService: PostsService,
    private readonly loggerService: LoggerService,
    @Optional()
    private readonly agentScopeContextService?: AgentScopeContextService,
    @Optional()
    private readonly postRepurposeService?: PostRepurposeService,
    @Optional()
    private readonly creditsUtilsService?: CreditsUtilsService,
    @Optional()
    private readonly sourcePostLibraryService?: SourcePostLibraryService,
    @Optional()
    private readonly translatePostHandler?: AgentTranslatePostToolHandler,
  ) {}

  /** Translate an existing post or thread into one draft per language. */
  translatePost(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (!this.translatePostHandler) {
      return Promise.resolve({
        creditsUsed: 0,
        error: 'Post translation is not available on this deployment.',
        success: false,
      });
    }
    return this.translatePostHandler.translatePost(params, ctx);
  }

  /**
   * Repurpose an existing post into a draft for another channel (#2588).
   * Deterministic mode is free; agent mode bills the content-engine rewrite
   * here (delegated billing), so the catalog cost is a ceiling, not a flat fee.
   * Both modes only ever produce drafts — the review gate stays intact.
   *
   * `sourcePostId` names a post the brand's own account published outside
   * Genfeed: it is saved as a Genfeed post first, with its media copied into
   * the Library, once the caller is proven to own its brand.
   */
  async repurposePost(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const sourcePostId = readOptionalString(params.sourcePostId);
    let postId = readOptionalString(params.postId);
    const platform = parsePlatform(readOptionalString(params.platform));
    const modeInput = readOptionalString(params.mode);
    const mode = Object.values(PostRepurposeMode).find(
      (candidate) => candidate === modeInput,
    );
    if ((!postId && !sourcePostId) || !platform || !mode) {
      return {
        creditsUsed: 0,
        error:
          'postId or sourcePostId, platform, and mode (deterministic | agent) are required to repurpose a post.',
        success: false,
      };
    }

    try {
      if (!postId && sourcePostId) {
        const saved = await this.saveSourcePost(sourcePostId, ctx);
        if (!saved.success) return saved.result;
        postId = saved.postId;
      }
      if (!postId) {
        return {
          creditsUsed: 0,
          error: 'postId or sourcePostId is required to repurpose a post.',
          success: false,
        };
      }
      const sourcePost = await this.postsService.findOneSelect(
        { id: postId, isDeleted: false, organizationId: ctx.organizationId },
        { brandId: true },
      );
      if (!sourcePost) {
        return {
          creditsUsed: 0,
          error: `Post ${postId} not found`,
          success: false,
        };
      }
      const brandId = readOptionalString(sourcePost.brandId);
      await authorizeSourceDraft(this.agentScopeContextService, ctx, brandId);

      const result = await this.postRepurposeService?.repurpose({
        ...(ctx.strategyId
          ? {
              agentRun: {
                strategyId: ctx.strategyId,
                workflowExecutionId: ctx.runId,
              },
            }
          : {}),
        credentialId: readOptionalString(params.credentialId),
        mode,
        organizationId: ctx.organizationId,
        platform,
        postId,
        userId: ctx.userId,
      });
      if (!result) {
        return {
          creditsUsed: 0,
          error: 'Post repurposing is not available on this deployment.',
          success: false,
        };
      }

      const creditsUsed =
        mode === PostRepurposeMode.AGENT ? TURBO_RUN_CAPTION_BASE_CREDITS : 0;
      if (creditsUsed > 0 && this.creditsUtilsService) {
        await this.creditsUtilsService.deductCreditsFromOrganization(
          ctx.organizationId,
          ctx.userId,
          creditsUsed,
          `Post repurpose (agent rewrite) ${postId}`,
          ActivitySource.SCRIPT,
          { brandId },
        );
      }

      return {
        creditsUsed,
        data: {
          adjustments: result.adjustments,
          id: String(result.draft.id),
          mode,
          platform,
          reviewTurboRunId: result.reviewTurboRunId || undefined,
          reviewItemId: result.reviewItemId || undefined,
          status: PostStatus.DRAFT,
        },
        isBillingDelegated: true,
        success: true,
      };
    } catch (error: unknown) {
      const detail = readRepurposeErrorDetail(error);
      if (!detail) {
        this.loggerService.error(
          `Post repurpose failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
          this.constructorName,
        );
      }
      return {
        creditsUsed: 0,
        error:
          detail ??
          'Post repurposing failed. Verify the post, target channel, and credential, then retry.',
        success: false,
      };
    }
  }
  private async saveSourcePost(
    sourcePostId: string,
    ctx: ToolExecutionContext,
  ): Promise<
    | { success: true; postId: string }
    | { success: false; result: AgentToolResult }
  > {
    if (!this.sourcePostLibraryService) {
      return {
        result: {
          creditsUsed: 0,
          error: 'Saving imported posts is not available on this deployment.',
          success: false,
        },
        success: false,
      };
    }
    const brandId = await this.sourcePostLibraryService.findBrandId(
      sourcePostId,
      ctx.organizationId,
    );
    if (!brandId) {
      return {
        result: {
          creditsUsed: 0,
          error: `Source post ${sourcePostId} not found`,
          success: false,
        },
        success: false,
      };
    }
    await authorizeSourceDraft(this.agentScopeContextService, ctx, brandId);
    try {
      const saved = await this.sourcePostLibraryService.saveAsPost(
        sourcePostId,
        { brandId, organizationId: ctx.organizationId, userId: ctx.userId },
      );
      return { postId: saved.postId, success: true };
    } catch (error: unknown) {
      if (!(error instanceof SourcePostMediaPendingError)) throw error;
      return {
        result: { creditsUsed: 0, error: error.message, success: false },
        success: false,
      };
    }
  }
}
