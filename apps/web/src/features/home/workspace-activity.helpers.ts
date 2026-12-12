import type { IActivity } from '@genfeedai/contracts/interfaces';

export function getActivityBadge(activity: IActivity): {
  status: 'completed' | 'failed' | 'in_progress' | 'recorded';
} {
  const key = (activity.key ?? '').toLowerCase();
  const normalized = (activity.status ?? activity.value ?? key).toLowerCase();

  if (
    normalized.includes('fail') ||
    normalized.includes('error') ||
    key.endsWith('-failed')
  ) {
    return { status: 'failed' };
  }

  if (
    normalized.includes('pending') ||
    normalized.includes('processing') ||
    key.endsWith('-processing') ||
    key.endsWith('-created')
  ) {
    return { status: 'in_progress' };
  }

  if (
    normalized.includes('complete') ||
    normalized.includes('publish') ||
    normalized.includes('success') ||
    normalized.includes('generated') ||
    key.endsWith('-completed') ||
    key.endsWith('-generated') ||
    key.endsWith('-published')
  ) {
    return { status: 'completed' };
  }

  // Generic log entry — blue info chip so the activity list isn't monochrome.
  return { status: 'recorded' };
}

/** The API already folds post lifecycles; fold duplicate outcome notifications too. */
export function summarizeWorkspaceActivity(
  activities: IActivity[],
): IActivity[] {
  const seen = new Set<string>();
  return [...activities]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .filter((activity) => {
      const outcome = getActivityBadge(activity).status;
      const identity =
        activity.entityId && activity.entityModel
          ? JSON.stringify([
              activity.organizationId,
              activity.brandId,
              activity.entityModel.toLowerCase(),
              activity.entityId,
              outcome,
            ])
          : activity.id;
      if (seen.has(identity)) return false;
      seen.add(identity);
      return true;
    });
}
