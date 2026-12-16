/**
 * TikTok Business API codes for a token that is expired, empty, or incorrect
 * and revoked. The advertiser has to authorize again; retrying cannot help.
 */
const INVALID_ACCESS_TOKEN_CODES: readonly number[] = [40102, 40104, 40105];

/** Codes for a working token that may not act on the requested advertiser. */
const ADVERTISER_DENIED_CODES: readonly number[] = [40001, 40106];

/** A failure TikTok reported itself, as opposed to a transport error. */
export class TikTokAdsApiError extends Error {
  readonly code: number;
  readonly requestId: string;

  constructor(code: number, message: string, requestId: string) {
    super(`TikTok API error ${code}: ${message} (request_id: ${requestId})`);
    this.name = 'TikTokAdsApiError';
    this.code = code;
    this.requestId = requestId;
  }
}

/**
 * The provider rejected the stored access token. It carries the provider code
 * and request id only, never the token, so it is safe to log.
 */
export class TikTokAdsAuthorizationError extends TikTokAdsApiError {
  override readonly name = 'TikTokAdsAuthorizationError';
}

export function toTikTokAdsApiError(
  code: number,
  message: string,
  requestId: string,
): TikTokAdsApiError {
  return INVALID_ACCESS_TOKEN_CODES.includes(code)
    ? new TikTokAdsAuthorizationError(code, message, requestId)
    : new TikTokAdsApiError(code, message, requestId);
}

export function isTikTokAdvertiserDeniedError(error: unknown): boolean {
  return (
    error instanceof TikTokAdsApiError &&
    ADVERTISER_DENIED_CODES.includes(error.code)
  );
}

export function isTikTokAdsAuthorizationError(
  error: unknown,
): error is TikTokAdsAuthorizationError {
  return error instanceof TikTokAdsAuthorizationError;
}
