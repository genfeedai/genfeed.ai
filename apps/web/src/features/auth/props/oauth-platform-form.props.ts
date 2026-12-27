import type { ConnectionAccount } from '@genfeedai/props/ui/feedback/connection-success.props';

export interface OAuthCallbackLocation {
  platform: string;
  searchParams: URLSearchParams;
}

export type OAuthPlatformFormContentProps = OAuthCallbackLocation;

export type VerifyResult =
  | { status: 'loading' }
  | { status: 'success'; account?: ConnectionAccount | null }
  /** Facebook shared no Page: the login was kept for Meta Ads only. */
  | { status: 'adsOnly' }
  /**
   * The provider token exchange succeeded, but the connected account is
   * ambiguous (Instagram: several eligible professional accounts and no
   * automatic resolution). `credentialId` identifies the unconnected,
   * unidentified row so the caller can fetch its candidate accounts and let
   * the operator pick one before the flow can be treated as complete.
   */
  | { status: 'selecting'; credentialId: string }
  | {
      status: 'error';
      canRestart: boolean;
      canRetry: boolean;
      errorMessage: string;
      errorTitle: string;
    };
