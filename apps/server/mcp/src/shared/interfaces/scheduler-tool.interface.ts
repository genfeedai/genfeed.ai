/** How an approved scheduling call runs (#13003). */
export interface SchedulerToolOptions {
  /** Batch posts the reviewer left out on the review card; never created. */
  excludedIndexes?: readonly number[];
}
