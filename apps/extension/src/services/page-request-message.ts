import { OUTLIER_BASELINE_EVENT } from '~services/outlier-baseline-event';
import { handleOutlierBaselineMessage } from '~services/outlier-baseline-message';
import {
  handlePageLibraryMessage,
  PAGE_LIBRARY_EVENTS,
} from '~services/page-library-message';

type SendResponse = (response?: Record<string, unknown>) => void;
type FetchDataUrl = (
  url: string,
  token?: string,
  maxSizeBytes?: number,
) => Promise<string | null>;

/** Requests from a page's content script that the background answers. */
export const PAGE_REQUEST_EVENTS: ReadonlySet<string> = new Set([
  ...PAGE_LIBRARY_EVENTS,
  OUTLIER_BASELINE_EVENT,
]);

export function handlePageRequestMessage(
  request: { event?: string },
  sendResponse: SendResponse,
  fetchDataUrl: FetchDataUrl,
): void {
  if (request.event === OUTLIER_BASELINE_EVENT) {
    handleOutlierBaselineMessage(request, sendResponse);
    return;
  }
  handlePageLibraryMessage(request, sendResponse, fetchDataUrl);
}
