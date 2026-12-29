import { isAxiosError } from 'axios';

interface GoogleAdsFailureBody {
  error?: {
    details?: Array<{
      errors?: Array<{ errorCode?: { authenticationError?: string } }>;
    }>;
  };
}

/**
 * True only when Google answers `NOT_ADS_USER`: the login is valid but belongs
 * to no Google Ads account. Reconnecting the same login can never help, so this
 * is an empty account list, not a rejected authorization.
 */
export function isGoogleLoginWithoutAdsAccountError(error: unknown): boolean {
  if (!isAxiosError<GoogleAdsFailureBody>(error)) {
    return false;
  }

  const details = error.response?.data?.error?.details;
  return (
    Array.isArray(details) &&
    details.some((detail) =>
      detail.errors?.some(
        ({ errorCode }) => errorCode?.authenticationError === 'NOT_ADS_USER',
      ),
    )
  );
}
