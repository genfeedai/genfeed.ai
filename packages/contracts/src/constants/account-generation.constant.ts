/**
 * `Post.source` of every placeholder an account or thread generation run
 * creates (#5786). A failed one can be retried under a new request key.
 */
export const ACCOUNT_GENERATION_POST_SOURCE = 'account-generation';

/**
 * Text of a post a generation run has not written yet. A row that still holds
 * it is never content: the publisher refuses it.
 */
export const GENERATION_PLACEHOLDER_TEXT = 'Generating...';
