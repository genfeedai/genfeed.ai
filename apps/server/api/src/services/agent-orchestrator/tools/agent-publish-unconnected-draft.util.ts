import type { PostsService } from '@api/collections/posts/services/posts.service';
import { buildConnectChannelCard } from '@api/services/agent-orchestrator/tools/agent-connect-card.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { TargetExecutionState } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  AgentPublishCardInput,
  AgentToolResult,
} from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';

type SaveDraft = (params: Record<string, unknown>) => Promise<AgentToolResult>;

/** The draft already saved from this asset in this thread, if there is one. */
async function findSavedDraft(
  postsService: Pick<PostsService, 'find'>,
  contentId: string,
  ctx: ToolExecutionContext,
): Promise<{ brandId: string; postId: string } | undefined> {
  const scope = ctx.validatedScope;
  if (!scope?.threadId || !scope.brandId) {
    return undefined;
  }
  const [post] = await postsService.find({
    agentThreadId: scope.threadId,
    brandId: scope.brandId,
    ingredientLinks: { some: { ingredientId: contentId } },
    isDeleted: false,
    organizationId: ctx.organizationId,
    targetExecutionState: TargetExecutionState.DRAFT,
  });
  return post ? { brandId: scope.brandId, postId: String(post.id) } : undefined;
}

/**
 * No channel is connected, so there is nowhere to publish: keeps the post as
 * a draft and offers to connect a channel. Asking again updates that draft
 * instead of saving another.
 */
export const saveUnconnectedPublishDraft = traced(
  'saveUnconnectedPublishDraft',
  async (input: {
    card: AgentPublishCardInput;
    ctx: ToolExecutionContext;
    postsService: Pick<PostsService, 'find'>;
    saveDraft: SaveDraft;
  }): Promise<AgentToolResult> => {
    const { card, ctx } = input;
    const connectCard = buildConnectChannelCard(APP_ROUTES.AGENT.ROOT);
    const content =
      card.caption ??
      card.channelCaptions?.[0]?.caption ??
      card.targets?.find((target) => target.caption)?.caption;
    const existing = await findSavedDraft(
      input.postsService,
      card.contentId,
      ctx,
    );
    if (existing && !content) {
      return {
        creditsUsed: 0,
        data: { hasConnectedChannel: false, id: existing.postId },
        nextActions: [connectCard],
        success: true,
      };
    }

    const draft = await input.saveDraft({
      contentId: card.contentId,
      ...(content ? { content } : {}),
      ...(existing ?? {}),
    });
    if (!draft.success) {
      return draft;
    }
    return {
      ...draft,
      data: { ...draft.data, hasConnectedChannel: false },
      nextActions: [...(draft.nextActions ?? []), connectCard],
    };
  },
);
