/** What a holder needs to renew, save under or give back its turn. */
export interface AgentTurnClaimHandle {
  fence: number;
  organizationId: string;
  threadId: string;
  turnId: string;
}

export interface AgentLocalTurnStart {
  deviceName: string;
  installKey: string;
  organizationId: string;
  threadId: string;
  turnId: string;
  userId: string;
}
