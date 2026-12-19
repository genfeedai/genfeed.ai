import type { PostDocument } from '@api/collections/posts/post.schema';
import {
  isExtensionPublicationCapture,
  resolveExtensionPublicationObservedVisibility,
} from '@api/collections/posts/services/post-publication-capture.util';
import { PostVisibility, TargetExecutionState } from '@genfeedai/contracts';
import {
  projectLegacyPostStatus,
  releaseRollupTargetState,
  resolvePostVisibility,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';

export function normalizePostDocument(document: unknown): PostDocument {
  const post = document as PostDocument;
  const persistedState = post.targetExecutionState as TargetExecutionState;
  const targetExecutionState = Object.values(TargetExecutionState).includes(
    persistedState,
  )
    ? persistedState
    : TargetExecutionState.DRAFT;
  const captureVisibility = resolveExtensionPublicationObservedVisibility(
    post.visibility,
  );
  const visibility = isExtensionPublicationCapture(post)
    ? captureVisibility === 'unknown'
      ? null
      : resolvePostVisibility(captureVisibility)
    : resolvePostVisibility(post.visibility);
  // A draft the provider holds is not public, whatever audience it was sent for.
  const rollupState = releaseRollupTargetState({
    ...post,
    targetExecutionState,
  }) as TargetExecutionState;
  return {
    ...post,
    status: projectLegacyPostStatus(
      rollupState,
      visibility ?? PostVisibility.PUBLIC,
    ),
    targetExecutionState,
    visibility,
  };
}
