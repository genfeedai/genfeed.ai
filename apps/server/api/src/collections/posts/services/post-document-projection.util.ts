import type { PostDocument } from '@api/collections/posts/post.schema';
import {
  isExtensionPublicationCapture,
  resolveExtensionPublicationObservedVisibility,
} from '@api/collections/posts/services/post-publication-capture.util';
import { TargetExecutionState } from '@genfeedai/contracts';
import {
  projectLegacyPostStatus,
  releaseRollupTargetState,
  resolvePostVisibility,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';

export const POST_STATUS_SELECT = {
  externalId: true,
  publicationDate: true,
  publishedAt: true,
  targetExecutionState: true,
  visibility: true,
} as const;

/** Project the same status for full documents and narrow post reads. */
export function projectPostState(
  post: Pick<PostDocument, keyof typeof POST_STATUS_SELECT>,
) {
  const persistedState = post.targetExecutionState as TargetExecutionState;
  const targetExecutionState = Object.values(TargetExecutionState).includes(
    persistedState,
  )
    ? persistedState
    : TargetExecutionState.DRAFT;
  const visibility = resolvePostVisibility(post.visibility);
  // A draft the provider holds is not public, whatever audience it was sent for.
  const rollupState = releaseRollupTargetState({
    ...post,
    targetExecutionState,
  });
  return {
    status: projectLegacyPostStatus(rollupState, visibility),
    targetExecutionState,
    visibility,
  };
}

export function normalizePostDocument(document: unknown): PostDocument {
  const post = document as PostDocument;
  const state = projectPostState(post);
  // A capture with unknown audience still projects a public status, but its
  // visibility must remain unknown on the document.
  const unknownAudience =
    isExtensionPublicationCapture(post) &&
    resolveExtensionPublicationObservedVisibility(post.visibility) ===
      'unknown';
  return {
    ...post,
    ...state,
    visibility: unknownAudience ? null : state.visibility,
  };
}
