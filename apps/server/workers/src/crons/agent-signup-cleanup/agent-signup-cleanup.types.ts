export type UnpaidSignup = {
  checkoutSessionId: string | null;
  id: string;
  organizationId: string | null;
  userId: string;
};

export type AgentSignupCleanupTotals = {
  awaitingPayment: number;
  deleted: number;
  failed: number;
};
