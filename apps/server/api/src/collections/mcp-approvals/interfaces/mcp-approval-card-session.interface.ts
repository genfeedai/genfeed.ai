export interface McpApprovalCardSessionRequest {
  approvalId: string;
  parentApiKeyId: string;
  userId: string;
}

export interface McpApprovalCardSession {
  expiresAt: string;
  key: string;
  keyId: string;
}
