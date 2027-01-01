export interface AgentWakeRecipient {
  event: { activityId: string | null; eventKey: string; payload: unknown };
  idempotencyKey: string;
  organizationId: string;
  user: { isDeleted: boolean };
  userId: string;
}

export type AgentWakeOutcome =
  | { providerMessageId: string; status: 'delivered' }
  | { reason: string; status: 'skipped' };
