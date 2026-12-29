/** What a holder needs to renew, save under or give back its turn. */
export interface AgentTurnClaimHandle {
  fence: number;
  organizationId: string;
  threadId: string;
  turnId: string;
}

export interface AgentLocalTurnStart {
  apiKeyId?: string;
  deviceName: string;
  installKey: string;
  /** The member chose to take the thread over from another computer. */
  isContinuedHere?: boolean;
  organizationId: string;
  threadId: string;
  turnId: string;
  userId: string;
}
