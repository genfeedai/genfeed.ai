/** Node and axios codes of a request that never got a connection to the provider. */
const CONNECT_FAILURE_CODES: ReadonlySet<string> = new Set([
  'EAI_AGAIN',
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

/**
 * True when the request never reached the provider: the error carries a
 * connect code, or every error inside an `AggregateError` does (Node reports
 * one per address it tried), or its `cause` does. A provider's own answer
 * (a 4xx or 5xx) is not a connect failure.
 */
export function isConnectFailure(error: unknown, depth = 0): boolean {
  if (typeof error !== 'object' || error === null || depth > 3) {
    return false;
  }
  const { cause, code, errors } = error as {
    cause?: unknown;
    code?: unknown;
    errors?: unknown;
  };
  if (typeof code === 'string' && CONNECT_FAILURE_CODES.has(code)) {
    return true;
  }
  if (Array.isArray(errors) && errors.length > 0) {
    return errors.every((inner) => isConnectFailure(inner, depth + 1));
  }
  return cause !== undefined && isConnectFailure(cause, depth + 1);
}
