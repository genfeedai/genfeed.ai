/** The billing fields every journaled video render carries. */
export interface HeldVideoRender {
  actorUserId: string;
  assetId?: string;
  billing: 'none' | 'released' | 'reserved' | 'settled';
  billingMode: 'byok' | 'platform';
  credits: number;
  operationId: string;
  reservationId?: string;
  updatedAt: string;
}

/** Where a render belongs, and how its hold, charge and errors are named. */
export interface HeldVideoRenderScope {
  brandId: string;
  /** Shown on the credit transaction. */
  chargeDescription: string;
  /** Prefix of every error code this render can record. */
  errorCodePrefix: string;
  operationTag: string;
  organizationId: string;
  runId: string;
  /** The identity the video pipeline keys the render's credit hold by. */
  sourceActionId: string;
}

export interface HeldVideoRenderOutcome {
  assetId?: string;
  billing: HeldVideoRender['billing'];
  errorCode?: string;
  state: 'failed' | 'ready';
}

/** The run's own journal writes for one render. */
export interface HeldVideoRenderJournal {
  fail: (outcome: HeldVideoRenderOutcome) => Promise<void>;
  patch: (
    patch: Partial<
      Pick<HeldVideoRender, 'assetId' | 'billing' | 'reservationId'>
    > & { state?: 'submitted' },
  ) => Promise<void>;
  readReservationId: () => Promise<string | undefined>;
}
