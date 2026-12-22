import type { AgentThread } from '@genfeedai/agent/models/agent-chat.model';
import type { IAgentThreadGeneratedAssets } from '@genfeedai/contracts/interfaces';

const LATEST_ASSET_LIMIT = 4;

/** Puts a picture a reply just brought in front of the ones already listed. */
function withNewPicture(
  generated: IAgentThreadGeneratedAssets | null | undefined,
  url: string | null | undefined,
): IAgentThreadGeneratedAssets | null | undefined {
  if (
    !generated ||
    !url ||
    generated.latest.some(
      (asset) => asset.url === url || asset.thumbnailUrl === url,
    )
  ) {
    return generated;
  }

  return {
    count: generated.count + 1,
    latest: [{ kind: 'image' as const, url }, ...generated.latest].slice(
      0,
      LATEST_ASSET_LIMIT,
    ),
  };
}

/**
 * Merges a patch into a listed thread. A thumbnail belongs to one picture, so a
 * patch that names another picture drops it unless it brings its own. That
 * picture also joins the generated ones, until the list is read again.
 */
export function mergeThreadPatch(
  thread: AgentThread,
  patch: Partial<AgentThread>,
): AgentThread {
  const isNewPicture =
    patch.lastGeneratedAssetUrl !== undefined &&
    patch.lastGeneratedAssetUrl !== thread.lastGeneratedAssetUrl;

  return {
    ...thread,
    ...(isNewPicture
      ? {
          generatedAssets: withNewPicture(
            thread.generatedAssets,
            patch.lastGeneratedAssetUrl,
          ),
          lastGeneratedAssetThumbnailUrl: null,
        }
      : {}),
    ...patch,
  };
}
