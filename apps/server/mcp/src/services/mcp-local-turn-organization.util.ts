import type { ClientService } from '@mcp/services/client.service';
import type { McpLocalTurn } from '@mcp/services/mcp-local-turn.util';

/**
 * Runs `work` in the organization of the thread a local CLI turn belongs to
 * (#14646). Desktop keeps one key while its owner moves between organizations,
 * so the key alone would send the turn's tools to the organization it was
 * issued for. The API names the thread's organization only to its owner; when
 * it does not, nothing runs.
 */
export async function runInLocalTurnOrganization<T>(
  client: Pick<ClientService, 'getThreadOrganizationId' | 'runInOrganization'>,
  localTurn: McpLocalTurn | undefined,
  work: () => Promise<T>,
): Promise<T> {
  if (!localTurn) return work();
  return client.runInOrganization(
    await client.getThreadOrganizationId(localTurn.threadId),
    work,
  );
}
