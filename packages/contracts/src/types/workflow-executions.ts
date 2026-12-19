export interface WorkflowExecutionListQueryParams {
  brandId?: string;
  /** Only runs created at or after this ISO instant. */
  createdFrom?: string;
  /** Only runs created before this ISO instant. */
  createdTo?: string;
  limit?: number;
  offset?: number;
  /** 1-based server page; sent with `limit`. */
  page?: number;
  sort?: string;
  status?: string;
  strategyId?: string;
  trigger?: string;
  workflowId?: string;
}

export interface WorkflowExecutionStats {
  active: number;
  completed: number;
  completedToday: number;
  failed: number;
  failedToday: number;
  total: number;
  totalCredits: number;
}

export interface WorkflowExecutionSummaryQueryParams
  extends Omit<
    WorkflowExecutionListQueryParams,
    'createdFrom' | 'createdTo' | 'limit' | 'offset' | 'page' | 'sort'
  > {
  dayStart: string;
  dayEnd: string;
}
