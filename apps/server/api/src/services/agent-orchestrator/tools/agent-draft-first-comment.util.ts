import { FIRST_COMMENT_LABEL } from '@api/collections/posts/services/post-first-comment.util';
import type { PostsService } from '@api/collections/posts/services/posts.service';
import { supportsFirstComment } from '@api/services/agent-orchestrator/tools/agent-thread-tool.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import {
  PostCategory,
  type PostVisibility,
  parsePlatform,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

const MAX_FIRST_COMMENT_LENGTH = 2000;

export type DraftFirstComment = { platform: string; text: string };

/**
 * The `firstComment` of a save_post call: `{ platform, text }`. The draft has
 * no channel of its own yet, so the call names the one the comment is for.
 * Returns `undefined` when none was sent and an error text when it is unusable.
 */
export function readDraftFirstComment(
  params: Record<string, unknown>,
): DraftFirstComment | { error: string } | undefined {
  const raw = params.firstComment;
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'firstComment must be an object with platform and text.' };
  }
  const { platform, text } = raw as Record<string, unknown>;
  if (typeof text !== 'string' || !text.trim()) {
    return { error: 'firstComment.text must be non-empty text.' };
  }
  if (text.trim().length > MAX_FIRST_COMMENT_LENGTH) {
    return {
      error: `firstComment.text is over ${MAX_FIRST_COMMENT_LENGTH} characters.`,
    };
  }
  if (!supportsFirstComment(platform)) {
    return {
      error:
        'First comments are only available for YouTube, Instagram, LinkedIn, Facebook and Reddit posts. Set firstComment.platform to one of them.',
    };
  }
  return { platform: String(platform).trim().toLowerCase(), text: text.trim() };
}

/** Saves the comment under the draft, replacing the one it already has. */
export const saveDraftFirstComment = traced(
  'saveDraftFirstComment',
  async (input: {
    brandId?: string;
    comment: DraftFirstComment;
    ctx: ToolExecutionContext;
    parentId: string;
    postsService: PostsService;
    visibility: PostVisibility;
  }): Promise<string> => {
    const { comment, ctx, parentId, postsService } = input;
    const children = await postsService.getChildren(
      parentId,
      ctx.organizationId,
      [],
      500,
    );
    const existing = children.find(
      (child) => child.category === PostCategory.TEXT,
    );
    if (existing) {
      await postsService.patch(
        String(existing.id),
        { description: comment.text },
        [],
      );
      return String(existing.id);
    }
    const created = await postsService.create({
      ...(ctx.runId ? { workflowExecutionId: ctx.runId } : {}),
      ...(ctx.strategyId ? { agentStrategyId: ctx.strategyId } : {}),
      agentContextSource: ctx.validatedScope?.source,
      agentContextVersion: ctx.validatedScope?.contextVersion,
      agentThreadId: ctx.validatedScope?.threadId,
      brandId: input.brandId,
      category: PostCategory.TEXT,
      description: comment.text,
      ingredients: [],
      label: FIRST_COMMENT_LABEL,
      order: children.length + 1,
      organizationId: ctx.organizationId,
      parentId,
      platform: parsePlatform(comment.platform),
      source: 'agent',
      targetExecutionState: TargetExecutionState.DRAFT,
      userId: ctx.userId,
      visibility: input.visibility,
    });
    return String(created.id);
  },
);
