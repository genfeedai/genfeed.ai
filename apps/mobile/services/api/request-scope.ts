import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import { ApiRequestError, apiRequest } from '@/services/api/base-http.service';

export interface RequestScope {
  brandId: string;
  organizationId: string;
}

let cachedScope: { scope: RequestScope; token: string } | null = null;
/** Counts the clears, so a read that started before one is not kept. */
let clears = 0;

function readScope(payload: unknown): RequestScope | null {
  if (!isRecord(payload) || !isRecord(payload.access)) {
    return null;
  }

  const organizationId = payload.access.organizationId;
  const brandId = payload.access.brandId;
  if (typeof organizationId !== 'string' || organizationId.trim() === '') {
    return null;
  }

  if (typeof brandId !== 'string' || brandId.trim() === '') {
    return null;
  }

  return {
    brandId: brandId.trim(),
    organizationId: organizationId.trim(),
  };
}

/** Call after the workspace changes, so the next request reads the new one. */
export function clearRequestScope(): void {
  cachedScope = null;
  clears += 1;
}

export async function loadRequestScope(token: string): Promise<RequestScope> {
  if (cachedScope?.token === token) {
    return cachedScope.scope;
  }

  const startedAt = clears;
  const payload = await apiRequest<unknown>(token, 'auth/bootstrap');
  if (startedAt !== clears) return loadRequestScope(token);
  const scope = readScope(payload);
  if (!scope) {
    throw new ApiRequestError(
      403,
      'An organization and brand are required before this workspace can load.',
    );
  }

  cachedScope = { scope, token };
  return scope;
}
