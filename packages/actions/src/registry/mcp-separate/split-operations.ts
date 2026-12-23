import type { McpSplitToolSpec } from '../../interfaces/mcp-separate-tool.interface';
import { GENERATION_SPLIT_TOOLS } from './split-generation-operations';
import { WORKSPACE_SPLIT_TOOLS } from './split-workspace-operations';

/**
 * Tools that pick their operation with an argument, listed as one tool per
 * operation where every operation needs its own definition. The original tool
 * still runs each call; `split-operations.spec.ts` fails when an operation or
 * a field here no longer exists on it.
 */
export const MCP_SPLIT_TOOLS: readonly McpSplitToolSpec[] = [
  ...GENERATION_SPLIT_TOOLS,
  ...WORKSPACE_SPLIT_TOOLS,
];
