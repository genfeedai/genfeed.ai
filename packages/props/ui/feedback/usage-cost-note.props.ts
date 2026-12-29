export interface UsageCostNoteProps {
  /** What the job would cost; unknown or free says nothing. */
  credits?: number | null;
  /** What the account has left; unknown says nothing. */
  remaining?: number | null;
  /** Workflow prices are checked again at admission. */
  isEstimate?: boolean;
  maximumCredits?: number;
  className?: string;
}
