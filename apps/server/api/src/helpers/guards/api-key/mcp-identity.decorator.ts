import { SetMetadata } from '@nestjs/common';

export const MCP_IDENTITY_KEY = 'mcpIdentity';
/** Only identity introspection may use the signed MCP lookup budget. */
export const McpIdentity = () => SetMetadata(MCP_IDENTITY_KEY, true);
