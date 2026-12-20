export type UnpaidSignup = {
  checkoutSessionId: string | null;
  id: string;
  userId: string;
};

export type AgentSignupCleanupTotals = {
  awaitingPayment: number;
  deleted: number;
  failed: number;
};
