export interface McpApprovalCardSessionRequest {
  approvalId: string;
  parentApiKeyId: string;
}

export interface McpApprovalCardSession {
  expiresAt: string;
  key: string;
  keyId: string;
}
