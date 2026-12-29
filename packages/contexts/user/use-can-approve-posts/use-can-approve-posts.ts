import { useOptionalUser } from '@genfeedai/contexts/user/user-context/user-context';
import { canApprovePosts } from '@genfeedai/contracts';

/**
 * Whether the viewer may approve posts. An unknown role counts as yes, so the
 * button never flickers while the role loads; the API has the last word.
 */
export function useCanApprovePosts(): boolean {
  const role = useOptionalUser()?.memberRole;
  return !role || canApprovePosts(role);
}
