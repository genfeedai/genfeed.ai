/** What a network answered for a batch of posts, by the network's own post id. */
export class AnalyticsBatch<T> extends Map<string, T> {
  /**
   * The posts the network said do not exist. A post that is only absent, or
   * whose metrics are not ready, is not in here.
   */
  readonly missingIds = new Set<string>();
}

/** An {@link AnalyticsBatch} as the collectors read it. */
export type AnalyticsBatchRead = Map<string, unknown> & {
  readonly missingIds?: ReadonlySet<string>;
};
