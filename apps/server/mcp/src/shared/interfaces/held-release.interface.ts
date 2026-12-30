/** One held post of a release, with the page where a member reviews it. */
export interface McpHeldReleaseTarget {
  platform: string;
  reason: string;
  reviewUrl?: string;
  /** The brand Policy rules it broke, as `rule: detail`. */
  rules?: string[];
  targetId: string;
}

/** A release that exists but is paused until a member reviews it (#15179). */
export interface McpHeldRelease {
  releaseId: string;
  targets: McpHeldReleaseTarget[];
}
