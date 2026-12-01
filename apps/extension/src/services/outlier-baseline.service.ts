import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import {
  OUTLIER_BASELINE_LOOKUP_MAX_HANDLES,
  OUTLIER_LIBRARY_LISTED_PLATFORMS,
  type OutlierCreatorBaseline,
  type OutlierLibraryListedPlatform,
} from '@genfeedai/contracts/interfaces/analytics/outlier-library.interface';
import {
  requireWorkspace,
  scopedWorkspaceRequest,
} from '~services/workspace.service';

const LOOKUP_FAILURE = 'Could not load creator baselines.';

export function isBaselinePlatform(
  value: unknown,
): value is OutlierLibraryListedPlatform {
  return OUTLIER_LIBRARY_LISTED_PLATFORMS.some(
    (platform) => platform === value,
  );
}

function parseBaseline(
  value: unknown,
  platform: OutlierLibraryListedPlatform,
): OutlierCreatorBaseline | null {
  if (!isRecord(value)) {
    return null;
  }
  const { displayName, handle, medianViews, readAt, sampleSize } = value;
  if (
    typeof handle !== 'string' ||
    typeof medianViews !== 'number' ||
    !Number.isFinite(medianViews) ||
    medianViews <= 0 ||
    typeof sampleSize !== 'number' ||
    !Number.isInteger(sampleSize) ||
    typeof readAt !== 'string'
  ) {
    return null;
  }
  return {
    displayName: typeof displayName === 'string' ? displayName : null,
    handle,
    medianViews,
    platform,
    readAt,
    sampleSize,
  };
}

/**
 * The typical post of each named creator, from the outlier library. Only the
 * platform and the creator handles leave the browser; a creator the library
 * has no ready baseline for is simply missing from the answer.
 */
export async function loadCreatorBaselines(
  platform: OutlierLibraryListedPlatform,
  handles: readonly string[],
): Promise<OutlierCreatorBaseline[]> {
  const wanted = [...new Set(handles)].slice(
    0,
    OUTLIER_BASELINE_LOOKUP_MAX_HANDLES,
  );
  if (wanted.length === 0) {
    return [];
  }
  const workspace = await requireWorkspace();
  const query = new URLSearchParams({
    handles: wanted.join(','),
    platform,
  });
  const response = await scopedWorkspaceRequest(
    `/outlier-library/baselines?${query}`,
    {},
    workspace,
  );
  if (!response.ok) {
    throw new Error(LOOKUP_FAILURE);
  }
  const document: unknown = await response.json();
  const rows =
    isRecord(document) && Array.isArray(document.data) ? document.data : [];
  return rows.flatMap((row) => {
    const baseline = parseBaseline(row, platform);
    return baseline ? [baseline] : [];
  });
}
