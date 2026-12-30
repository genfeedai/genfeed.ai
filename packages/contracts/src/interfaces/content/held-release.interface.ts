/** One post of a held release: which channel it is for and why it was held. */
export interface IHeldReleaseTarget {
  credentialId: string;
  platform: string;
  /** Why the post was held, in words meant for the person. */
  reason: string;
  /** The brand Policy rules it broke, as `rule: detail`. */
  rules?: string[];
  targetId: string;
}

/**
 * A release that exists but whose posts were refused approval and paused
 * (#15179). It travels with the refusal, so a client can open or resume this
 * release instead of creating another one.
 */
export interface IHeldRelease {
  /** Slug of the release's brand, for its web link; null when unresolved. */
  brandSlug: string | null;
  /** Slug of the release's organization, for its web link. */
  organizationSlug: string | null;
  releaseId: string;
  /** Only the held posts; an approved post of the same release is left out. */
  targets: IHeldReleaseTarget[];
}
