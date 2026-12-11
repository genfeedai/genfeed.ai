/**
 * The balance below which an organization is "running low"
 * (`LowCreditThresholdService`). `threshold` is null when no alert applies:
 * neither a default-image price nor a paid grant is known.
 */
export interface ILowCreditStanding {
  isNeverPaid: boolean;
  threshold: number | null;
}
