import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { PostTranslationService } from '@api/collections/posts/services/post-translation.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { AgentScopeContextService } from '@api/index';
import { authorizeSourceDraft } from '@api/services/agent-orchestrator/tools/agent-publish-mcp-draft-only.util';
import { readRepurposeErrorDetail } from '@api/services/agent-orchestrator/tools/agent-repurpose-error.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import { ActivitySource, PostStatus } from '@genfeedai/contracts';
import { contentLanguageSchema } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const languagesSchema = contentLanguageSchema.array().min(1);

/**
 * The `translate_post` agent tool: saves a post, or its whole thread, as one
 * draft per language. Reached through `AgentPublishToolHandler.translatePost`.
 */
@Traced()
@Injectable()
export class AgentTranslatePostToolHandler {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly postsService: PostsService,
    private readonly loggerService: LoggerService,
    private readonly agentScopeContextService: AgentScopeContextService,
    private readonly postTranslationService: PostTranslationService,
    private readonly creditsUtilsService: CreditsUtilsService,
  ) {}

  async translatePost(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const postId = readOptionalString(params.postId);
    const languages = languagesSchema.safeParse(params.languages);
    if (!postId || !languages.success) {
      return {
        creditsUsed: 0,
        error: `postId and languages (one or more of ${contentLanguageSchema.options.join(', ')}) are required to translate a post.`,
        success: false,
      };
    }

    try {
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

      const result = await this.postTranslationService.translate({
        ...(ctx.strategyId
          ? {
              agentRun: {
                strategyId: ctx.strategyId,
                workflowExecutionId: ctx.runId,
              },
            }
          : {}),
        languages: [...new Set(languages.data)],
        organizationId: ctx.organizationId,
        postId,
        userId: ctx.userId,
      });
      await this.creditsUtilsService.deductCreditsFromOrganization(
        ctx.organizationId,
        ctx.userId,
        result.creditCost,
        `Post translation ${postId}`,
        ActivitySource.SCRIPT,
        { brandId },
      );

      return {
        creditsUsed: result.creditCost,
        data: {
          drafts: result.drafts.map((draft) => ({
            id: String(draft.id),
            language: draft.language,
          })),
          failedLanguages: result.failedLanguages,
          sourcePostId: postId,
          status: PostStatus.DRAFT,
        },
        isBillingDelegated: true,
        success: true,
      };
    } catch (error: unknown) {
      const detail = readRepurposeErrorDetail(error);
      if (!detail) {
        this.loggerService.error(
          `Post translation failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
          this.constructorName,
        );
      }
      return {
        creditsUsed: 0,
        error:
          detail ?? 'The translation failed. Nothing was charged. Retry later.',
        success: false,
      };
    }
  }
}
