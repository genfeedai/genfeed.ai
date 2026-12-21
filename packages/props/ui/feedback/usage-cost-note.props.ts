export interface UsageCostNoteProps {
  /** What the job would cost; unknown or free says nothing. */
  credits?: number | null;
  /** What the account has left; unknown says nothing. */
  remaining?: number | null;
  /** The cost rests on a guessed length, so the note says it is an estimate. */
  isEstimate?: boolean;
  className?: string;
}
