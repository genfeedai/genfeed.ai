import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type { PostsService } from '@api/collections/posts/services/posts.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import {
  isOrganicPostingPlatform,
  type Platform,
  parsePlatform,
} from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

const NAME_THE_NETWORK =
  'Name the network this draft is written for in platform, such as x, linkedin, instagram or facebook. No account is needed: the person picks it when they approve.';

function readFirstCommentPlatform(params: Record<string, unknown>): unknown {
  const comment = params.firstComment;
  return comment && typeof comment === 'object' && 'platform' in comment
    ? comment.platform
    : undefined;
}

/**
 * The network a new draft is written for. The reviewer sees the draft as that
 * network shows it, so an agent names it, or continues a draft that has one.
 * The account stays open until a person approves.
 */
export const resolveDraftNetwork = traced(
  'resolveDraftNetwork',
  async (
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
    postsService: Pick<PostsService, 'findOne'>,
  ): Promise<{ platform: Platform } | { error: string }> => {
    const [firstOfMany] = Array.isArray(params.platforms)
      ? params.platforms
      : [];
    const named = readOptionalString(params.platform ?? firstOfMany);
    const draftPostId = readOptionalString(params.draftPostId);
    const replaced =
      !named && draftPostId
        ? await postsService.findOne({
            id: draftPostId,
            isDeleted: false,
            organizationId: ctx.organizationId,
          })
        : null;
    const platform = parsePlatform(
      named ?? replaced?.platform ?? readFirstCommentPlatform(params),
    );
    if (!platform || !isOrganicPostingPlatform(platform)) {
      return {
        error: named
          ? `${named} is not a network Genfeed posts to. ${NAME_THE_NETWORK}`
          : NAME_THE_NETWORK,
      };
    }
    assertPlatformAvailable(platform);
    return { platform };
  },
);
