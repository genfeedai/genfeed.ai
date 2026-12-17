import type { IPost } from '@genfeedai/contracts/interfaces';

export interface UsePostTranslationOptions {
  /** Runs when several drafts were created, for a list on screen to reread. */
  onTranslated?: () => unknown;
}

export interface UsePostTranslationResult {
  openPostTranslation: (post: IPost) => void;
}
