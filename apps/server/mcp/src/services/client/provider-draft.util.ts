import { TargetExecutionState } from '@genfeedai/contracts';
import type { IReleaseGroup } from '@genfeedai/contracts/interfaces';

/**
 * The API keeps a delivered provider draft's target state at `published`, so
 * nothing delivers it again, and flags it. A tool result has no reader for the
 * flag, so each flagged target reads as the draft it is.
 */
export function withProviderDraftTargets(
  release: IReleaseGroup,
): IReleaseGroup {
  return Array.isArray(release.targets)
    ? {
        ...release,
        targets: release.targets.map((target) =>
          target.isProviderDraft === true
            ? { ...target, executionState: TargetExecutionState.DRAFT }
            : target,
        ),
      }
    : release;
}
