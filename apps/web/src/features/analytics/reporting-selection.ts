import { Platform } from '@genfeedai/contracts';
import { isEntityId } from '@genfeedai/contracts/api-types/helpers/entity-id';

export interface AnalyticsReportingSelection {
  startDate: string;
  endDate: string;
  platform?: string;
  credentialId?: string;
}

/** Validate at the URL boundary without turning an invalid selection into all accounts. */
export function isAnalyticsReportingSelectionValid(
  selection: AnalyticsReportingSelection,
): boolean {
  return (
    (!selection.platform ||
      Object.values(Platform).includes(selection.platform as Platform)) &&
    (!selection.credentialId || isEntityId(selection.credentialId))
  );
}

export function buildAnalyticsPerformanceQuery(
  selection: AnalyticsReportingSelection,
): string {
  return new URLSearchParams({
    startDate: selection.startDate,
    endDate: selection.endDate,
    ...(selection.platform ? { platform: selection.platform } : {}),
    ...(selection.credentialId ? { credentialId: selection.credentialId } : {}),
  }).toString();
}

/** A destination stays distinct when one original is delivered to multiple accounts. */
export function analyticsDestinationKey(post: {
  postId: string;
  platform: string;
  credentialId?: string;
}): string {
  return `${post.postId}:${post.platform}:${post.credentialId ?? ''}`;
}
