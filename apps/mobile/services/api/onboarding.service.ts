import type {
  IOnboardingDraftContext,
  IOnboardingDraftRun,
  IOnboardingFirstDraftsResult,
  IOnboardingScanResult,
} from '@genfeedai/contracts/interfaces';
import { apiRequest } from '@/services/api/base-http.service';

interface Bootstrap {
  access: {
    isOnboardingCompleted: boolean;
    brandId: string;
    organizationId: string;
    creditsBalance: number;
  };
  brands?: { id: string; label?: string }[];
}
export async function readWelcome(token: string) {
  const { access, brands } = await apiRequest<Bootstrap>(
    token,
    'auth/bootstrap',
  );
  if (access.isOnboardingCompleted === true) return null;
  if (
    !access.brandId ||
    !access.organizationId ||
    access.isOnboardingCompleted !== false
  )
    throw new Error(
      'Your workspace is still being set up. Try again in a moment.',
    );
  const path = `onboarding/brands/${encodeURIComponent(access.brandId)}`;
  const brand = brands?.find((b) => b.id === access.brandId);
  return {
    path,
    name: brand?.label || 'your brand',
    credits: access.creditsBalance,
  };
}
export function scan(token: string, path: string, url: string) {
  return apiRequest<IOnboardingScanResult>(token, `${path}/scan`, {
    method: 'POST',
    body: { url },
  });
}
export function savedDrafts(token: string, path: string) {
  return apiRequest<IOnboardingDraftRun | null>(token, `${path}/drafts`);
}
export function firstDrafts(
  token: string,
  path: string,
  context: IOnboardingDraftContext,
) {
  return apiRequest<IOnboardingFirstDraftsResult>(token, `${path}/drafts`, {
    method: 'POST',
    body: { context },
  });
}
export function finish(token: string) {
  return apiRequest(token, 'users/me', {
    method: 'PATCH',
    body: { isOnboardingCompleted: true },
  });
}
