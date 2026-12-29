import type { FundedSubmission } from '@api/collections/workflows/services/workflow-funded-dispatch.util';

/** Who pays for a step. */
export interface WorkflowStepChargeScope {
  brandId?: string;
  organizationId: string;
  userId: string;
}

/** One step of one run: it is charged at most once, even when it runs again. */
export interface WorkflowStepRunScope extends WorkflowStepChargeScope {
  executionId: string;
  nodeId: string;
}

/** The hold behind one provider-callback step. */
export interface WorkflowStepOutputFunding extends FundedSubmission {
  /** Returns whatever no output claimed. Always runs after dispatch. */
  releasePool(): Promise<void>;
}
