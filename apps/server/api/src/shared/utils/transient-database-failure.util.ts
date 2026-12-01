const TRANSIENT_PRISMA_CODES = new Set([
  'P1001',
  'P1002',
  'P1008',
  'P1017',
  'P2024',
  'P2028',
  'P2034',
]);

const TRANSIENT_MESSAGE_PATTERN =
  /timeout exceeded when trying to connect|timed out fetching a new connection|connection terminated|connection (?:reset|refused)|econnreset|econnrefused|TransactionWriteConflict/i;

/**
 * A database failure that goes away on its own: an exhausted or unreachable
 * connection pool, a dropped connection, a serialization abort. Callers that
 * have a durable replay report it as a warning instead of a fault.
 */
export function isTransientDatabaseFailure(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (typeof code === 'string' && TRANSIENT_PRISMA_CODES.has(code)) return true;
  return typeof message === 'string' && TRANSIENT_MESSAGE_PATTERN.test(message);
}
