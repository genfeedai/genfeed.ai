/** The signed-in member in the organization the request is for. */
export interface AgentMember {
  apiKeyId?: string;
  sessionId?: string;
  organizationId: string;
  userId: string;
}
