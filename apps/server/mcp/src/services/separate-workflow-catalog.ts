import type { McpWorkflowToolSource } from '@genfeedai/actions';
import type { WorkflowTemplate } from '@mcp/shared/interfaces/workflow.interface';
import { SharedLookup } from '@mcp/shared/utils/shared-lookup.util';

const CATALOG_TTL_MS = 60_000;
const CATALOG_KEY = 'catalog';

/**
 * The workflow catalog the `/mcp/chatgpt` tool list is generated from, so a
 * workflow is listed as soon as the API has it. Only fields that are the same
 * for every organization are kept: one instance serves the whole process.
 */
export class SeparateWorkflowCatalog {
  private readonly lookup = new SharedLookup<McpWorkflowToolSource[]>(
    CATALOG_TTL_MS,
    1,
  );
  private last?: McpWorkflowToolSource[];

  /**
   * A failed read answers with the last catalog that was read. With none, it
   * fails, so a client never keeps a list with the workflows silently missing.
   */
  async read(
    load: () => Promise<WorkflowTemplate[]>,
  ): Promise<McpWorkflowToolSource[]> {
    try {
      this.last = await this.lookup.get(CATALOG_KEY, async () =>
        (await load()).map(
          ({
            description,
            effect,
            id,
            inputs,
            isDestructive,
            isOpenWorld,
            name,
            variations,
          }) => ({
            description,
            effect,
            id,
            inputs,
            isDestructive,
            isOpenWorld,
            name,
            variations,
          }),
        ),
      );
      return this.last;
    } catch (error: unknown) {
      if (this.last) return this.last;
      throw error;
    }
  }
}
