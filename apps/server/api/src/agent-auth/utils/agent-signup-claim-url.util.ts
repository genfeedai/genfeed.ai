import { APP_ROUTES } from '@genfeedai/contracts/constants';

const TRAILING_SLASHES = /\/+$/;

function claimPage(appUrl: string): string {
  return `${appUrl.replace(TRAILING_SLASHES, '')}${APP_ROUTES.AGENT_AUTH_CLAIM}`;
}

/** The page where the person who paid takes over the workspace. */
export function agentSignupClaimUrl(appUrl: string, sessionId: string): string {
  return `${claimPage(appUrl)}?session=${encodeURIComponent(sessionId)}`;
}

/**
 * Where Stripe Checkout sends the person afterwards. Stripe fills in the
 * session id itself, so its placeholder must stay unencoded.
 */
export function agentSignupRedirectUrls(appUrl: string): {
  cancel: string;
  success: string;
} {
  return {
    cancel: `${claimPage(appUrl)}?payment=cancelled`,
    success: `${claimPage(appUrl)}?session={CHECKOUT_SESSION_ID}`,
  };
}
