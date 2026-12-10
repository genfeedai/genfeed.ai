import crypto from 'node:crypto';
import path from 'node:path';

const ANONYMOUS_ACCOUNT = 'anonymous';

function partitionKey(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
}

/**
 * Resolves the local control-plane SQLite path for one Genfeed server and
 * account. Studio runs, delegations, decisions and thread lineage must never be
 * shared between accounts or servers that use the same desktop profile, so each
 * (server, user) pair gets its own database. Segments are hashed so ids can
 * never introduce path separators or traversal.
 */
export function resolveStudioDatabasePath(params: {
  serverId: string;
  userDataPath: string;
  userId?: string | null;
}): string {
  const { serverId, userDataPath, userId } = params;
  return path.join(
    userDataPath,
    'local-control-plane',
    partitionKey(serverId),
    partitionKey(userId?.trim() || ANONYMOUS_ACCOUNT),
    'studio.sqlite',
  );
}
