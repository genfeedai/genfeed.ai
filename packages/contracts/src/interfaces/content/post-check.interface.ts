export type PostCheckFindingCode =
  | 'banned_words'
  | 'black'
  | 'blank'
  | 'does_not_open'
  | 'frozen'
  | 'length'
  | 'shape'
  | 'silent';

export interface PostCheckFinding {
  code: PostCheckFindingCode;
  /** What is wrong, in a sentence the owner of the post can act on. */
  message: string;
}

/**
 * What Genfeed found on its own in a post that is scheduled or waiting for
 * approval. The look is free, and it never changes, holds or delays the post.
 */
export interface PostCheckResult {
  version: 1;
  /** `unavailable`: the check could not run. The post shows nothing then. */
  state: 'clear' | 'found' | 'unavailable';
  findings: PostCheckFinding[];
  checkedAt: string;
  /** The text, media and channel that were looked at; a check runs once for each. */
  fingerprint: string;
  /** Failed tries in a row for this fingerprint. */
  attempts: number;
}
