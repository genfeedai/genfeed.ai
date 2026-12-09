/**
 * True when the files service answered 422: it read the request and decided the
 * bytes are not an image it can open (corrupt, unsupported, or over the pixel
 * limit). Callers turn that into their own "not an image" outcome; any other
 * failure (service down, timeout, 5xx) is an outage and keeps propagating.
 */
export function isUnreadableImageError(error: unknown): boolean {
  const status = (error as { response?: { status?: unknown } } | null)?.response
    ?.status;
  return status === 422;
}
