import { THREADS_KEYWORD_SEARCH_SCOPE } from '@genfeedai/contracts/constants';

/**
 * Scopes for a Threads authorization. Keyword search is added only on request:
 * the permission has its own Meta app review, and Meta can refuse the whole
 * authorization for a scope the app lacks.
 */
export function buildThreadsAuthScopes(
  isKeywordSearchRequested = false,
): string[] {
  return [
    'threads_basic',
    'threads_content_publish',
    'threads_manage_insights',
    'threads_manage_replies',
    'threads_read_replies',
    ...(isKeywordSearchRequested ? [THREADS_KEYWORD_SEARCH_SCOPE] : []),
  ];
}
