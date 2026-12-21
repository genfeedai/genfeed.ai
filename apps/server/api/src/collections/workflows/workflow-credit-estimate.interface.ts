export interface WorkflowCreditEstimateInput {
  actorScopes?: string[];
  actorUserId: string;
  apiKeyId?: string;
  /** Price these inputs. Wins over the inputs of `runId`. */
  inputValues?: Record<string, unknown>;
  /** Price only these steps. Empty means all steps. */
  nodeIds?: string[];
  organizationId: string;
  /** Price the inputs of this saved run, for running it again. */
  runId?: string;
  workflowId: string;
}

/** Credits of one step. `null` means the price cannot be known before the run. */
export type WorkflowStepCredits = number | null;

export interface WorkflowStepPricing {
  /** The action the step runs, or its node type. */
  nodeType: string;
  /**
   * `'quoted'` steps take their price from the quote that funds a run, and
   * `'speech'` steps from the length of their text.
   */
  pricing: 'quoted' | 'speech' | WorkflowStepCredits;
}

export interface WorkflowSpeechEstimate {
  credits: WorkflowStepCredits;
  /** The text comes from an earlier step, so its length is a guess. */
  isEstimate: boolean;
}
