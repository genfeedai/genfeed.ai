import type { AgentThread } from '@genfeedai/agent/models/agent-chat.model';

/**
 * Merges a patch into a listed thread. A thumbnail belongs to one picture, so a
 * patch that names another picture drops it unless it brings its own.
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
    ...(isNewPicture ? { lastGeneratedAssetThumbnailUrl: null } : {}),
    ...patch,
  };
}
