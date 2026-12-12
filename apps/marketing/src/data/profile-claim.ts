import { EnvironmentService } from '@services/core/environment.service';

function claimUrl(brandId: string): string {
  return `${EnvironmentService.apiEndpoint}/public/brands/${encodeURIComponent(brandId)}/claim`;
}

/**
 * True when this public profile was prepared for someone and can be claimed
 * now. A failed call reads as false, so the button simply stays hidden.
 */
export async function fetchProfileClaimable(
  brandId: string,
  signal?: AbortSignal,
): Promise<boolean> {
  const response = await fetch(claimUrl(brandId), {
    cache: 'no-store',
    signal,
  });
  if (!response.ok) return false;
  const body = (await response.json()) as {
    data?: { isClaimable?: unknown } | null;
  };
  return body.data?.isClaimable === true;
}

/** Asks for the claim email; true when the API accepted the request. */
export async function requestProfileClaim(brandId: string): Promise<boolean> {
  const response = await fetch(claimUrl(brandId), { method: 'POST' });
  return response.ok;
}
