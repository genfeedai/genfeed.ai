import { Platform } from '@genfeedai/contracts';

/** How a new post leaves the modal; the lifecycle follows from it, never from a field. */
export type PostSubmitIntent = 'draft' | 'publish' | 'schedule';

/**
 * Above this an X post is a long post: stored as long-form, and refused by X for
 * an account without long posts. Not a limit on what can be written.
 */
export const X_STANDARD_POST_LIMIT = 280;

export function isXPlatform(platform: string | undefined | null): boolean {
  return platform === Platform.TWITTER;
}
