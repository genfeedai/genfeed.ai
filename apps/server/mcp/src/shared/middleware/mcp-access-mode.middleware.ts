import type { McpEndpoint } from '@genfeedai/mcp-kit';
import type { McpRequest } from '@mcp/shared/interfaces/mcp-request.interface';
import type { NextFunction, Response } from 'express';

const TRAILING_SLASHES_PATTERN = /\/+$/;

const ROUTE_ENDPOINTS: Readonly<Record<string, McpEndpoint>> = {
  '/mcp/admin': 'admin',
  '/mcp/chatgpt': 'chatgpt',
  '/mcp/claude': 'claude',
};

export function mcpAccessModeMiddleware(
  req: McpRequest,
  _res: Response,
  next: NextFunction,
): void {
  const route = req.path.replace(TRAILING_SLASHES_PATTERN, '').toLowerCase();
  req.routeEndpoint = ROUTE_ENDPOINTS[route] ?? 'standard';
  next();
}
