import type { WorkflowExecutionStats } from '@genfeedai/contracts/types';
import type { KPICardProps } from '@props/ui/kpi/kpi-card.props';

export interface RunStatsStripProps {
  /** More tiles for the same grid, so a page shows one even group. They
   * put the grid at four columns. */
  extraItems?: KPICardProps[];
  isLoading: boolean;
  /** True when the last statistics request failed or returned garbage;
   * `stats` is then a fallback, not a fresh summary. */
  isStatsDegraded?: boolean;
  stats: WorkflowExecutionStats;
}
