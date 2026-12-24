/** The awaited steps of a route confirmation or an explicit switch. */
export type ConfirmationStep =
  | 'activate'
  | 'clear-caches'
  | 'device-wipe'
  | 'membership-read'
  | 'read-after-activate'
  | 'session-token';

/**
 * Which step a confirmation is on and how long the earlier ones took, so one
 * that runs out of time can say where it stopped. Names and durations only:
 * nothing here identifies a member or an organization.
 */
export class ConfirmationSteps {
  private readonly durationsMs: Partial<Record<ConfirmationStep, number>> = {};
  private pending: { startedAt: number; step: ConfirmationStep } | null = null;

  public enter(step: ConfirmationStep): void {
    const now = Date.now();
    if (this.pending) {
      const { startedAt, step: finished } = this.pending;
      this.durationsMs[finished] =
        (this.durationsMs[finished] ?? 0) + now - startedAt;
    }
    this.pending = { startedAt: now, step };
  }

  public snapshot(): {
    durationsMs: Partial<Record<ConfirmationStep, number>>;
    pendingStep: ConfirmationStep | null;
  } {
    return {
      durationsMs: { ...this.durationsMs },
      pendingStep: this.pending?.step ?? null,
    };
  }
}
