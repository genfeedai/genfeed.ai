import type { OrganizationOption } from '@genfeedai/contracts/interfaces';
import { apiRequest } from '@/services/api/base-http.service';
import {
  clearRequestScope,
  loadRequestScope,
  type RequestScope,
} from '@/services/api/request-scope';

export interface Workspaces {
  current: RequestScope;
  organizations: OrganizationOption[];
}

/** Reads the current workspace fresh: another device may have changed it. */
export async function fetchWorkspaces(token: string): Promise<Workspaces> {
  clearRequestScope();
  const [current, organizations] = await Promise.all([
    loadRequestScope(token),
    apiRequest<OrganizationOption[]>(token, 'organizations', {
      params: { mine: true },
    }),
  ]);

  return { current, organizations };
}

export async function activateOrganization(
  token: string,
  organizationId: string,
): Promise<void> {
  await apiRequest(
    token,
    `organizations/${encodeURIComponent(organizationId)}/activate`,
    { method: 'PATCH' },
  );
}

/** The brand must belong to the active organization. */
export async function selectBrand(
  token: string,
  brandId: string,
): Promise<void> {
  await apiRequest(token, `users/me/brands/${encodeURIComponent(brandId)}`, {
    body: {},
    method: 'PATCH',
  });
}
