import { SetMetadata } from '@nestjs/common';

export const MCP_OPERATOR_ACCESS_KEY = 'mcpOperatorAccess';

/**
 * Marks an `/admin/*` route as reviewed for the MCP operator layer. Only a
 * route (or a controller) carrying it can be reached by an operator session on
 * `/mcp/admin`; every other admin route stays on the IP allowlist.
 */
export const McpOperatorAccess = () =>
  SetMetadata(MCP_OPERATOR_ACCESS_KEY, true);
