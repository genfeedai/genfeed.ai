import { OUTLIER_BASELINE_LOOKUP_MAX_HANDLES } from '@genfeedai/contracts/interfaces/analytics/outlier-library.interface';
import {
  isBaselinePlatform,
  loadCreatorBaselines,
} from '~services/outlier-baseline.service';
import { logger } from '~utils/logger.util';

type SendResponse = (response?: Record<string, unknown>) => void;

const MAX_HANDLE_LENGTH = 100;

interface OutlierBaselineRequest {
  event?: string;
  handles?: unknown;
  platform?: unknown;
}

function readHandles(value: unknown): string[] | null {
  if (
    !Array.isArray(value) ||
    value.length > OUTLIER_BASELINE_LOOKUP_MAX_HANDLES
  ) {
    return null;
  }
  return value.every(
    (handle) =>
      typeof handle === 'string' &&
      handle.length > 0 &&
      handle.length <= MAX_HANDLE_LENGTH,
  )
    ? (value as string[])
    : null;
}

/**
 * A page's outlier badges ask for the typical post of the creators on screen.
 * Only the platform and the handles are sent on to the Genfeed API.
 */
export function handleOutlierBaselineMessage(
  request: OutlierBaselineRequest,
  sendResponse: SendResponse,
): void {
  const handles = readHandles(request.handles);
  if (!isBaselinePlatform(request.platform) || !handles) {
    sendResponse({ error: 'Invalid baseline request.', success: false });
    return;
  }
  void loadCreatorBaselines(request.platform, handles)
    .then((baselines) => sendResponse({ data: baselines, success: true }))
    .catch((error: unknown) => {
      logger.error('Outlier baseline lookup failed', error);
      sendResponse({
        error:
          error instanceof Error && error.message
            ? error.message
            : 'Could not load creator baselines.',
        success: false,
      });
    });
}
