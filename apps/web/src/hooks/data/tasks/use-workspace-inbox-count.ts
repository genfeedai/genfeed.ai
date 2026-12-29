'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { TasksService } from '@services/management/tasks.service';
import { useQuery } from '@tanstack/react-query';
import { useCanReadBrandData } from '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand';
import { persistQueryMeta } from '@/lib/query-cache/persisted-query-cache';

/**
 * The rail and menu badge polls on every page and only needs the unread count,
 * so it asks for the count without the receipt list. Its key extends the
 * read-state key, so saving a receipt (which invalidates that key) refreshes it.
 */
export function useWorkspaceInboxCount(): number {
  const { getToken, orgId, userId } = useAuthIdentity();
  const { organizationId: workspaceOrganizationId } = useBrand();
  const canReadBrandData = useCanReadBrandData();
  const scopeId = orgId || workspaceOrganizationId;
  const state = useQuery({
    // The key carries the scope, so a read made before it is known would be
    // made again under the real key a moment later.
    enabled: canReadBrandData && Boolean(userId) && Boolean(scopeId),
    queryFn: async ({ signal }) => {
      const token = await resolveAuthToken(getToken);
      if (!token) throw new Error('Authentication required');
      return TasksService.getInstance(token).findInboxReadState(signal, {
        countOnly: true,
      });
    },
    meta: persistQueryMeta(),
    queryKey: ['workspace-inbox-read', userId, scopeId, 'count'],
    refetchInterval: 60_000,
  });
  return state.data?.unreadCount ?? 0;
}
