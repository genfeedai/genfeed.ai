import { getAppSignUpUrl } from '@data/app-links';
import { normalizeSignupReferralCode } from '@genfeedai/helpers';

/**
 * The app's sign-up URL, carrying the profile owner's referral code when it is
 * a well-formed one; a malformed code is dropped, never forwarded.
 */
export function getProfileSignupHref(referralCode?: string | null): string {
  const signUpUrl = new URL(getAppSignUpUrl());
  const code = normalizeSignupReferralCode(referralCode);

  if (code) {
    signUpUrl.searchParams.set('ref', code);
  }

  return signUpUrl.toString();
}
