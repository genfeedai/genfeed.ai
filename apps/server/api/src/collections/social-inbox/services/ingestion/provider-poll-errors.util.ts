import { isTwitterCreditsDepletedError } from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import {
  isObjectLike,
  readNonEmptyString,
} from '@genfeedai/utils/data/extract.util';

function readProviderStatus(error: unknown): unknown {
  if (!isObjectLike(error)) {
    return undefined;
  }
  const responseStatus = isObjectLike(error.response)
    ? error.response.status
    : undefined;
  return error.status ?? error.code ?? error.statusCode ?? responseStatus;
}

/**
 * Extracts a human-readable provider error message from Axios/HTTP responses
 * (Meta Graph `error.message`, LinkedIn/X `message` or `detail`) before
 * falling back to `error.message` (which for Axios is only "Request failed
 * with status code 4xx").
 */
export function extractProviderErrorMessage(error: unknown): string {
  if (isObjectLike(error)) {
    const responseData = isObjectLike(error.response)
      ? error.response.data
      : undefined;
    if (isObjectLike(responseData)) {
      const nestedError = isObjectLike(responseData.error)
        ? readNonEmptyString(responseData.error.message)
        : undefined;
      const directMessage =
        nestedError ??
        readNonEmptyString(responseData.message) ??
        readNonEmptyString(responseData.detail) ??
        readNonEmptyString(responseData.error_description);
      if (directMessage) {
        return directMessage;
      }
    }
    const ownMessage = readNonEmptyString(error.message);
    if (ownMessage) {
      return ownMessage;
    }
  }
  return error instanceof Error && error.message
    ? error.message
    : String(error);
}

/**
 * X answers `dm_events` with 403 when the token's grant has no `dm.read`,
 * which is the case for every account connected before the scope was
 * requested and whose grant predates scope capture. A spend-cap 403 is not
 * about the grant, so reconnecting would not clear it.
 */
export function isProviderForbidden(error: unknown): boolean {
  if (isTwitterCreditsDepletedError(error)) {
    return false;
  }
  const status = readProviderStatus(error);
  return status === 403 || status === '403';
}

export function isProviderRateLimit(error: unknown): boolean {
  if (!isObjectLike(error) || isTwitterCreditsDepletedError(error)) {
    return false;
  }

  const status = readProviderStatus(error);
  if (status === 429 || status === '429') {
    return true;
  }

  const message =
    typeof error.message === 'string' ? error.message.toLowerCase() : '';
  return (
    message.includes('429') ||
    message.includes('rate limit') ||
    message.includes('too many requests') ||
    isObjectLike(error.rateLimit)
  );
}
