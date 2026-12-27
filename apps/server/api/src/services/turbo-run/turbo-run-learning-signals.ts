import type { HarnessProfilesService } from '@api/collections/harness-profiles/services/harness-profiles.service';
import { resolveRefusalLessons } from '@api/collections/harness-profiles/utils/refusal-lessons.util';
import type { ITurboRunLearningSignals } from '@genfeedai/contracts/interfaces';

/**
 * Counts the earlier reviews that shape a batch at generation time: approved
 * drafts kept in `examples.good` and tracked in `goodFeedback`, and refusals
 * that `resolveRefusalLessons` turns into directives.
 *
 * A refusal that is too old, too rare or has no picked reason is not counted;
 * telling the reviewer a batch "used" it would be untrue.
 *
 * Returns undefined without a brand, a profile or any signal: the receipt only
 * exists when there is something to say.
 */
export async function resolveTurboRunLearningSignals(
  harnessProfilesService: HarnessProfilesService | undefined,
  organizationId: string,
  brandId: string | null | undefined,
): Promise<ITurboRunLearningSignals | undefined> {
  if (!harnessProfilesService || !brandId) {
    return undefined;
  }

  const profile = await harnessProfilesService.getActiveForBrand(
    organizationId,
    brandId,
  );
  const positiveExamples = new Set(profile?.examples?.good ?? []);
  const approvalCount = (profile?.goodFeedback ?? []).filter((entry) =>
    positiveExamples.has(entry.content),
  ).length;

  const { refusalCount } = resolveRefusalLessons(profile?.avoidFeedback);

  return approvalCount > 0 || refusalCount > 0
    ? { approvalCount, refusalCount }
    : undefined;
}
