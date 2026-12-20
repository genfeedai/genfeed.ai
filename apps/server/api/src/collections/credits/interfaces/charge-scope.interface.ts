/**
 * The server-only name of one piece of charged work, carried in a workflow's
 * non-persisted runtimeContext. A retry under the same scope settles to the
 * same charge, so it is never charged twice.
 */
export interface ChargeScopeRuntime {
  chargeScope: string;
}

/** What a server caller passes to run work under its own charge scope. */
export interface ChargeScopeOptions {
  chargeScope?: string;
}
