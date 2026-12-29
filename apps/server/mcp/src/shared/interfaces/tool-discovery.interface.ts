import type { McpToolOutput } from '@genfeedai/actions';

/**
 * Whatever exposes the role-filtered catalog to the discovery handlers. Declared
 * standalone (not importing `ToolRegistryService`) so `tool-discovery.tool.ts`
 * has no dependency back on the registry.
 */
export interface ToolDiscoverySource {
  /** The role-filtered list this connection serves. */
  getTools(): McpToolOutput[];
  /**
   * Tools the caller's role could use that this connection was not granted, each
   * with the reason. Discovery names them so a missing permission does not read
   * as a missing feature.
   */
  readonly ungrantedTools: UngrantedTool[];
}

export interface UngrantedTool {
  reason: string;
  tool: McpToolOutput;
}

export interface ToolDiscoveryEntry {
  name: string;
  actions: string[];
  description: string;
  mutationPolicy: string;
  creditCost: number;
  requiredRole: McpToolOutput['requiredRole'];
}
