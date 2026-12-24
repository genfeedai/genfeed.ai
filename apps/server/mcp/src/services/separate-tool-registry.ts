import {
  canRunCatalogWorkflows,
  declaredWorkflowRun,
  McpToolInputError,
  type McpToolOutput,
  type McpWorkflowToolSource,
  rewriteSeparateToolReferences,
  separateToolExecutes,
  separateWorkflowToolName,
  toSeparateMcpTools,
  toSeparateWorkflowTools,
  toStandardMcpCall,
  toStandardWorkflowCall,
} from '@genfeedai/actions';
import type { ClientService } from '@mcp/services/client.service';
import { toSeparateToolResult } from '@mcp/services/separate-tool-result.util';
import type { SeparateWorkflowCatalog } from '@mcp/services/separate-workflow-catalog';
import type { ToolRegistryService } from '@mcp/services/tool-registry.service';
import { mcpToolFailureResult } from '@mcp/tools/requested-organization.util';
import { withCardMetadata } from '@mcp/ui/card-data';

type StandardRegistry = Pick<
  ToolRegistryService,
  'describeAvailability' | 'handleToolCall'
>;
type ToolCall = Parameters<ToolRegistryService['handleToolCall']>[0];

interface SeparateToolRegistryOptions {
  catalog: SeparateWorkflowCatalog;
  client: Pick<ClientService, 'listWorkflowTemplates'>;
  /** The tools the standard endpoint lists to this connection. */
  listStandardTools: () => McpToolOutput[];
  registry: StandardRegistry;
}

/**
 * The tools of `/mcp/chatgpt`: one per operation and one per catalog workflow,
 * generated from the standard list. It decides names and wording only. Every
 * call is turned into the standard call it stands for and handed to the same
 * registry, whose permission, tenant and approval checks then apply.
 */
export class SeparateToolRegistry {
  constructor(private readonly options: SeparateToolRegistryOptions) {}

  async listTools(): Promise<McpToolOutput[]> {
    const standard = this.options.listStandardTools();
    const operations = toSeparateMcpTools(standard, withCardMetadata);
    if (!canRunCatalogWorkflows(standard)) return operations;
    return [
      ...operations,
      ...toSeparateWorkflowTools(await this.readCatalog(), withCardMetadata),
    ];
  }

  async handleToolCall(call: ToolCall) {
    try {
      const { approvalAnswer, arguments: args, name } = call;
      const standardCall =
        toStandardMcpCall(name, args) ??
        (await this.toWorkflowCall(name, args));
      const result = await this.options.registry.handleToolCall({
        ...standardCall,
        ...(approvalAnswer ? { approvalAnswer } : {}),
      });
      return toSeparateToolResult(result, name);
    } catch (error: unknown) {
      return toSeparateToolResult(mcpToolFailureResult(error), call.name);
    }
  }

  /** The original tool a listed tool runs, whose result schema it has. */
  executedTool(name: string): string {
    return separateToolExecutes(name) ?? 'execute_workflow';
  }

  describe(text: string): string {
    return rewriteSeparateToolReferences(
      this.options.registry.describeAvailability(text),
    );
  }

  private async toWorkflowCall(name: string, args: Record<string, unknown>) {
    const workflow = canRunCatalogWorkflows(this.options.listStandardTools())
      ? (await this.readCatalog()).find(
          (entry) =>
            separateWorkflowToolName(entry.id) === name &&
            toSeparateWorkflowTools([entry]).length > 0,
        )
      : undefined;
    if (!workflow) {
      throw new McpToolInputError(
        `Unknown tool: ${name}. Refresh the tool list of this connection.`,
        'name',
      );
    }
    return {
      ...toStandardWorkflowCall(workflow.id, args),
      declaredRun: declaredWorkflowRun(workflow),
    };
  }

  private readCatalog(): Promise<McpWorkflowToolSource[]> {
    return this.options.catalog.read(() =>
      this.options.client.listWorkflowTemplates(),
    );
  }
}
