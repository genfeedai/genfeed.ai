import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import type {
  BrandCopyCheckResult,
  BrandCopyCheckService,
} from '@api/services/brand-copy-check/brand-copy-check.service';
import { traced } from '@libs/tracing/traced';

export type DraftCopyChecker = Pick<
  BrandCopyCheckService,
  'check' | 'recordOnPost'
>;

export type DraftBrandCheck = BrandCopyCheckResult | { status: 'unavailable' };

function readCheckPlatform(
  params: Record<string, unknown>,
): string | undefined {
  const comment = params.firstComment;
  const commentPlatform =
    comment && typeof comment === 'object'
      ? readOptionalString((comment as Record<string, unknown>).platform)
      : undefined;
  const platforms = Array.isArray(params.platforms)
    ? readOptionalString(params.platforms[0])
    : undefined;
  return (
    readOptionalString(params.platform) ??
    platforms ??
    commentPlatform
  )?.toLowerCase();
}

/**
 * Checks the copy of a saved draft against the brand's deterministic rules and
 * shows what it breaks on the draft's review item. The draft is saved either
 * way, since a person reviews it; a check that cannot run says so instead of
 * failing the save.
 */
export const checkSavedDraftCopy = traced(
  'checkSavedDraftCopy',
  async (input: {
    brandId?: string;
    checker?: DraftCopyChecker;
    ctx: ToolExecutionContext;
    params: Record<string, unknown>;
    postId: string;
    text: string;
  }): Promise<DraftBrandCheck | undefined> => {
    const { brandId, checker, ctx, params, postId, text } = input;
    if (!checker || !brandId || !text) return undefined;
    try {
      const result = await checker.check({
        apiKeyId: ctx.apiKeyContext?.apiKeyId,
        brandId,
        contentType: 'post',
        isApiKey: ctx.apiKeyContext?.isApiKey,
        organizationId: ctx.organizationId,
        platform: readCheckPlatform(params),
        scopes: ctx.apiKeyContext?.scopes,
        text,
        userId: ctx.userId,
      });
      await checker.recordOnPost(ctx.organizationId, postId, result);
      return result;
    } catch {
      return { status: 'unavailable' };
    }
  },
);
