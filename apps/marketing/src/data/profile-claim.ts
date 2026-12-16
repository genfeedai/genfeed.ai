import { EnvironmentService } from '@services/core/environment.service';
import { parseJsonResponse } from '@website-src/api/parse-json-response';

function claimUrl(brandId: string): string {
  return `${EnvironmentService.apiEndpoint}/public/brands/${encodeURIComponent(brandId)}/claim`;
}

/** Seconds the profile page keeps the answer, the same as the page itself. */
const CLAIMABLE_REVALIDATE_SECONDS = 300;

/**
 * True when this public profile was prepared for someone and can be claimed
 * now. Read while the page renders and kept as long as the page. A failed call
 * reads as false, so the button simply stays hidden.
 */
export async function fetchProfileClaimable(brandId: string): Promise<boolean> {
  try {
    const response = await fetch(claimUrl(brandId), {
      next: { revalidate: CLAIMABLE_REVALIDATE_SECONDS },
    });
    if (!response.ok) return false;
    const body = await parseJsonResponse<{
      data?: { isClaimable?: unknown } | null;
    }>(response);
    return body?.data?.isClaimable === true;
  } catch {
    return false;
  }
}

/** Asks for the claim email; true when the API accepted the request. */
export async function requestProfileClaim(brandId: string): Promise<boolean> {
  const response = await fetch(claimUrl(brandId), { method: 'POST' });
  return response.ok;
}
