/**
 * Deferred MCP write-action approval state. Values match Prisma
 * `McpApprovalStatus` exactly.
 *
 * `mcp_approvals.status` is a Postgres enum column: a mutating MCP tool
 * persists a PENDING row instead of executing, and a human resolves it.
 *
 * @see packages/prisma/prisma/schema.prisma `enum McpApprovalStatus`
 * @see packages/contracts/__tests__/enums/prisma-parity.enum.test.ts
 */
export const McpApprovalStatus = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  DECLINED: 'DECLINED',
} as const;

export type McpApprovalStatus =
  (typeof McpApprovalStatus)[keyof typeof McpApprovalStatus];
