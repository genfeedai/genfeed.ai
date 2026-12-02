import { SetMetadata } from '@nestjs/common';

export const MCP_OPERATOR_ACCESS_KEY = 'mcpOperatorAccess';

/**
 * Marks a route as reviewed for the MCP operator layer. Only a route (or a
 * controller) carrying it can be reached by an operator session on
 * `/mcp/admin` or by an operator key; every other admin route stays on the IP
 * allowlist. `GET /auth/whoami` carries it too, since the MCP server resolves
 * an operator key's identity there.
 */
export const McpOperatorAccess = () =>
  SetMetadata(MCP_OPERATOR_ACCESS_KEY, true);
