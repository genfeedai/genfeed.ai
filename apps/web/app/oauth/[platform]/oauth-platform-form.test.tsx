import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberOAuthConnectContext } from '@/hooks/auth/use-platform-oauth-connect/oauth-connect-context';
import OAuthPlatformForm from './oauth-platform-form';

const mockInstagramAccountSelector = vi.fn();
const BRAND_ID = '11111111-1111-4111-8111-111111111111';
const VERIFIED_CREDENTIAL_ID = '22222222-2222-4222-8222-222222222222';

const mocks = vi.hoisted(() => ({
  authIdentity: {
    isLoaded: true,
    isSignedIn: true,
  },
  getServicesService: vi.fn(),
  loggerError: vi.fn(),
  loggerInfo: vi.fn(),
  postVerify: vi.fn(),
  navigate: vi.fn(),
  callbackParams: new URLSearchParams(),
}));

const { clearClientProtectedBootstrapCache } = vi.hoisted(() => ({
  clearClientProtectedBootstrapCache: vi.fn(),
}));

vi.mock(
  '@contexts/providers/protected-bootstrap/client-protected-bootstrap',
  () => ({ clearClientProtectedBootstrapCache }),
);

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getServicesService,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => mocks.authIdentity,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return {
    useTranslations: () => translateFromCatalog('pages.oauth.platformCallback'),
  };
});

vi.mock('@services/core/logger.service', () => ({
  logger: {
    error: mocks.loggerError,
    info: mocks.loggerInfo,
  },
}));

vi.mock('@services/external/services.service', () => ({
  ServicesService: vi.fn(),
}));

vi.mock('@/components/analytics/AnalyticsPublicRouteSync', () => ({
  default: () => <div data-testid="analytics-public-route-sync" />,
}));

vi.mock(
  '@/features/auth/components/modals/brands/instagram/InstagramAccountSelector',
  () => ({
    default: (props: {
      credentialId: string;
      onBack?: () => void;
      onConnected: () => void;
    }) => {
      mockInstagramAccountSelector(props);
      return (
        <div data-testid="instagram-account-selector">
          <button onClick={props.onConnected} type="button">
            confirm-selection
          </button>
          <button onClick={props.onBack} type="button">
            cancel-selection
          </button>
        </div>
      );
    },
  }),
);

vi.mock(
  '@/features/auth/components/modals/brands/google-business/GoogleBusinessLocationSelector',
  () => ({
    default: (props: { credentialId: string }) => (
      <div data-testid="google-business-location-selector">
        {props.credentialId}
      </div>
    ),
  }),
);

vi.mock('./oauth-return-navigation', () => ({
  navigateToReturnPath: mocks.navigate,
}));

/** The callback page reads its input from the URL the provider redirected to. */
function renderCallback(platform: string) {
  const query = mocks.callbackParams.toString();
  window.history.replaceState(
    null,
    '',
    `/oauth/${platform}${query ? `?${query}` : ''}`,
  );

  return render(<OAuthPlatformForm />);
}

describe('OAuthPlatformForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The stored return path is per-test state: providers drop query params,
    // so a leak here would mask a regression in the sessionStorage channel.
    window.sessionStorage.clear();
    mocks.authIdentity = {
      isLoaded: true,
      isSignedIn: true,
    };
    mocks.callbackParams = new URLSearchParams({
      code: 'code-1',
      return_to: '/settings/publishing',
      state: 'state-1',
    });
    mocks.postVerify.mockResolvedValue({
      id: 'credential-1',
      isConnected: true,
    });
    mocks.getServicesService.mockResolvedValue({
      postVerify: mocks.postVerify,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '/');
  });

  it('server-renders a visible pending shell instead of an empty body', () => {
    const html = renderToString(<OAuthPlatformForm />);

    expect(html).toContain('Connecting your account…');
    expect(mocks.postVerify).not.toHaveBeenCalled();
  });

  it('exchanges the callback code once and shows the returned account', async () => {
    mocks.callbackParams = new URLSearchParams({
      code: 'code-from-url',
      state: 'state-from-url',
    });
    mocks.postVerify.mockResolvedValue({
      externalName: 'Shayla',
      id: 'credential-1',
      isConnected: true,
    });

    renderCallback('instagram');

    expect(await screen.findByText('Instagram Connected')).toBeVisible();
    expect(screen.getByText('Shayla')).toBeVisible();
    expect(mocks.postVerify.mock.calls).toEqual([
      [{ code: 'code-from-url', state: 'state-from-url' }],
    ]);
  });

  it('shows the connected account picture with the platform logo', async () => {
    mocks.postVerify.mockResolvedValue({
      externalAvatar: 'https://cdn.example/shayla.jpg',
      externalHandle: 'shayla',
      externalName: 'Shayla',
      id: 'credential-1',
      isConnected: true,
    });

    renderCallback('instagram');

    expect(await screen.findByText('Instagram Connected')).toBeVisible();
    expect(
      document.querySelector('[data-connection-account]'),
    ).toBeInTheDocument();
    expect(
      document.querySelector('[data-connection-platform="Instagram"]'),
    ).toBeInTheDocument();
  });

  it('says no Page was shared instead of reporting Facebook as connected', async () => {
    mocks.postVerify.mockResolvedValue({
      externalId: null,
      externalName: 'Person',
      id: 'credential-1',
      isConnected: true,
      platform: 'facebook',
    });

    renderCallback('facebook');

    expect(
      await screen.findByText('No Facebook Page was shared'),
    ).toBeVisible();
    expect(screen.getByText(/works for Meta Ads only/)).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Connect a Page' }),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Keep for ads' })).toHaveAttribute(
      'href',
      '/settings/publishing',
    );
    expect(screen.queryByText('Facebook Connected')).toBeNull();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('verifies an OAuth callback and redirects to the return path', async () => {
    renderCallback('instagram');

    expect(
      screen.getByText('Connecting your Instagram account…'),
    ).toBeVisible();
    expect(screen.getByTestId('analytics-public-route-sync')).toBeVisible();

    await waitFor(() => {
      expect(mocks.postVerify).toHaveBeenCalledWith({
        code: 'code-1',
        state: 'state-1',
      });
    });
    expect(mocks.loggerInfo).toHaveBeenCalledWith(
      'POST /services/instagram/verify success',
    );
    expect(screen.getByText('Instagram Connected')).toBeVisible();
    expect(
      document.querySelector('[data-connection-brand="Instagram"]'),
    ).toHaveStyle({ color: '#E1306C' });
    expect(clearClientProtectedBootstrapCache).toHaveBeenCalledTimes(1);

    expect(mocks.navigate).toHaveBeenCalledWith('/settings/publishing');
  });

  it('leaves as soon as the account is verified, with the confirmation on screen', async () => {
    renderCallback('instagram');

    // No timer stands between the confirmation and the navigation.
    expect(await screen.findByText('Instagram Connected')).toBeVisible();
    expect(mocks.navigate.mock.calls).toEqual([['/settings/publishing']]);
  });

  it('returns the verified account for an optional import after authorization', async () => {
    rememberOAuthConnectContext({
      brandId: BRAND_ID,
      credentialId: '33333333-3333-4333-8333-333333333333',
      shouldOfferHistoryImport: true,
    });
    mocks.callbackParams.set(
      'return_to',
      '/org/brand/settings/profile?tab=social',
    );
    mocks.postVerify.mockResolvedValue({
      brandId: BRAND_ID,
      id: VERIFIED_CREDENTIAL_ID,
      isConnected: true,
    });

    renderCallback('youtube');

    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(await screen.findByText('YouTube Connected')).toBeVisible();
    expect(mocks.navigate).toHaveBeenCalledWith(
      `/org/brand/settings/profile?tab=social&historyImportCredentialId=${VERIFIED_CREDENTIAL_ID}`,
    );
  });

  it('forwards the issuer a Bluesky callback names so the API can check it', async () => {
    mocks.callbackParams = new URLSearchParams({
      code: 'code-1',
      iss: 'https://bsky.social',
      state: 'state-1',
    });

    renderCallback('bluesky');

    await waitFor(() => {
      expect(mocks.postVerify).toHaveBeenCalledWith({
        code: 'code-1',
        iss: 'https://bsky.social',
        state: 'state-1',
      });
    });
  });

  it('accepts the code of a TikTok Ads callback under its own name', async () => {
    mocks.callbackParams = new URLSearchParams({
      auth_code: 'ads-code',
      state: 'oauth-state',
    });

    renderCallback('tiktok-ads');

    await waitFor(() => {
      expect(mocks.postVerify).toHaveBeenCalledWith({
        code: 'ads-code',
        state: 'oauth-state',
      });
    });
  });

  it('returns to the stored page when the provider drops query params', async () => {
    // Brand integrations store the origin page in sessionStorage because the
    // provider redirect drops query params (no return_to survives Twitter).
    // Literal key mirrors OAUTH_RETURN_TO_STORAGE_KEY without importing the
    // hook module into this test.
    mocks.callbackParams = new URLSearchParams({
      code: 'code-1',
      state: 'state-1',
    });
    window.sessionStorage.setItem(
      'oauth_return_to',
      '/demo/brand/settings/profile',
    );

    renderCallback('twitter');

    await waitFor(() => {
      expect(mocks.postVerify).toHaveBeenCalledWith({
        code: 'code-1',
        state: 'state-1',
      });
    });

    expect(mocks.navigate).toHaveBeenCalledWith('/demo/brand/settings/profile');
    expect(window.sessionStorage.getItem('oauth_return_to')).toBeNull();
  });

  it('rejects a stored off-origin path and redirects to the default path', async () => {
    mocks.callbackParams = new URLSearchParams({
      code: 'code-1',
      state: 'state-1',
    });
    window.sessionStorage.setItem('oauth_return_to', '//evil.com');

    renderCallback('twitter');

    await waitFor(() => {
      expect(mocks.postVerify).toHaveBeenCalledWith({
        code: 'code-1',
        state: 'state-1',
      });
    });

    expect(mocks.navigate).toHaveBeenCalledWith(
      '/agent?settings=organization%2Fapi-keys',
    );
    expect(mocks.navigate).not.toHaveBeenCalledWith(
      expect.stringContaining('evil.com'),
    );
  });

  it('rejects an off-origin return_to and redirects to the default path', async () => {
    mocks.callbackParams = new URLSearchParams({
      code: 'code-1',
      return_to: '//evil.com',
      state: 'state-1',
    });

    renderCallback('instagram');

    await waitFor(() => {
      expect(mocks.postVerify).toHaveBeenCalledWith({
        code: 'code-1',
        state: 'state-1',
      });
    });

    expect(mocks.navigate).toHaveBeenCalledWith(
      '/agent?settings=organization%2Fapi-keys',
    );
    expect(mocks.navigate).not.toHaveBeenCalledWith(
      expect.stringContaining('evil.com'),
    );
  });

  it('forwards the X Ads OAuth 1.0a request token and verifier', async () => {
    mocks.callbackParams = new URLSearchParams({
      oauth_token: 'request-token',
      oauth_verifier: 'oauth-verifier',
      return_to: '/settings/publishing',
    });

    renderCallback('x-ads');

    await waitFor(() => {
      expect(mocks.postVerify).toHaveBeenCalledWith({
        oauthToken: 'request-token',
        oauthVerifier: 'oauth-verifier',
      });
    });
    expect(mocks.navigate).toHaveBeenCalledWith('/settings/publishing');
  });

  it('waits for the authenticated session to hydrate before verifying', async () => {
    mocks.authIdentity = {
      isLoaded: false,
      isSignedIn: false,
    };
    const { rerender } = renderCallback('twitter');

    expect(mocks.getServicesService).not.toHaveBeenCalled();

    mocks.authIdentity = {
      isLoaded: true,
      isSignedIn: true,
    };
    rerender(<OAuthPlatformForm />);

    await waitFor(() => {
      expect(mocks.postVerify).toHaveBeenCalledWith({
        code: 'code-1',
        state: 'state-1',
      });
    });
    expect(mocks.getServicesService).toHaveBeenCalledTimes(1);
  });

  it('preserves the callback through sign-in when the session expired', () => {
    mocks.authIdentity = {
      isLoaded: true,
      isSignedIn: false,
    };

    renderCallback('twitter');

    expect(mocks.getServicesService).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Sign In' })).toHaveAttribute(
      'href',
      `/login?callbackUrl=${encodeURIComponent(
        '/oauth/twitter?code=code-1&return_to=%2Fsettings%2Fpublishing&state=state-1',
      )}`,
    );
  });

  it('retries verification without requiring another provider redirect', async () => {
    mocks.getServicesService
      .mockRejectedValueOnce(new Error('Authentication token unavailable'))
      .mockResolvedValueOnce({
        postVerify: mocks.postVerify,
      });

    renderCallback('twitter');

    const retry = await screen.findByRole('button', { name: 'Try again' });
    fireEvent.click(retry);

    await waitFor(() => {
      expect(mocks.postVerify).toHaveBeenCalledWith({
        code: 'code-1',
        state: 'state-1',
      });
    });
    expect(mocks.getServicesService).toHaveBeenCalledTimes(2);
  });

  it('persists a provider denial through verify instead of exchanging a code', async () => {
    mocks.callbackParams = new URLSearchParams({
      error: 'access_denied',
      return_to: '/settings/publishing',
      state: 'state-1',
    });
    mocks.postVerify.mockRejectedValueOnce(new Error('Authorization denied'));

    renderCallback('twitter');

    await waitFor(() => {
      expect(mocks.postVerify).toHaveBeenCalledWith({
        error: 'access_denied',
        state: 'state-1',
      });
    });
    expect(screen.getByText('Connection Failed')).toBeVisible();
    expect(
      screen.getByText(
        'Authorization was denied. You can try connecting again.',
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Try again' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Restart authorization' }),
    ).not.toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('renders failure state and default back link when verification fails', async () => {
    mocks.callbackParams = new URLSearchParams({ code: 'bad-code' });
    mocks.postVerify.mockRejectedValueOnce(new Error('verify failed'));

    renderCallback('youtube');

    await waitFor(() => {
      expect(mocks.loggerError).toHaveBeenCalledWith(
        'POST /services/youtube/verify failed',
        { error: expect.any(Error), reportToSentry: true },
      );
    });

    expect(screen.getByText('Connection Failed')).toBeVisible();
    expect(
      screen.getByText('Failed to verify your account. Please try again.'),
    ).toBeVisible();
    expect(screen.getByText('Go back')).toHaveAttribute(
      'href',
      '/agent?settings=organization%2Fapi-keys',
    );
    expect(
      screen.queryByRole('button', { name: 'Try again' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Restart authorization' }),
    ).toBeVisible();
    expect(mocks.navigate).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole('button', { name: 'Restart authorization' }),
    );
    expect(mocks.navigate).toHaveBeenCalledWith(
      '/agent?settings=organization%2Fapi-keys',
    );
    expect(mocks.postVerify).toHaveBeenCalledTimes(1);
  });

  it('shows an expected 400 to the user without reporting it to Sentry', async () => {
    const rejection = Object.assign(new Error('Bad Request'), { status: 400 });
    mocks.postVerify.mockRejectedValueOnce(rejection);

    renderCallback('instagram');

    expect(await screen.findByText('Connection Failed')).toBeVisible();
    expect(mocks.loggerError).toHaveBeenCalledWith(
      'POST /services/instagram/verify failed',
      { error: rejection, reportToSentry: false },
    );
  });

  it('explains a missing Instagram grant and starts a fresh authorization for the same brand', async () => {
    window.sessionStorage.setItem(
      'oauth_connect_context',
      JSON.stringify({
        brandId: BRAND_ID,
        credentialId: VERIFIED_CREDENTIAL_ID,
      }),
    );
    const postConnect = vi.fn().mockResolvedValue({
      url: 'https://www.facebook.com/v26.0/dialog/oauth?state=fresh',
    });
    mocks.getServicesService.mockResolvedValue({
      postConnect,
      postVerify: mocks.postVerify,
    });
    mocks.postVerify.mockRejectedValueOnce({
      errors: [{ code: 'instagram_missing_scopes', status: '400' }],
    });
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);

    renderCallback('instagram');

    expect(
      await screen.findByText('Instagram permission missing'),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Meta did not grant access to your Instagram professional account. Restart authorization and allow access to the account you want to connect.',
      ),
    ).toBeVisible();

    fireEvent.click(
      screen.getByRole('button', { name: 'Restart authorization' }),
    );

    await waitFor(() => {
      expect(postConnect).toHaveBeenCalledWith({
        brandId: BRAND_ID,
        credentialId: VERIFIED_CREDENTIAL_ID,
      });
    });
    expect(open).toHaveBeenCalledWith(
      'https://www.facebook.com/v26.0/dialog/oauth?state=fresh&return_to=%2Fsettings%2Fpublishing',
      '_self',
    );
    expect(mocks.postVerify).toHaveBeenCalledTimes(1);
  });

  it('explains a missing YouTube channel and starts a fresh authorization', async () => {
    const brandId = '11111111-1111-4111-8111-111111111111';
    const credentialId = '22222222-2222-4222-8222-222222222222';
    window.sessionStorage.setItem(
      'oauth_connect_context',
      JSON.stringify({ brandId, credentialId }),
    );
    const postConnect = vi.fn().mockResolvedValue({
      id: credentialId,
      url: 'https://accounts.google.com/o/oauth2/v2/auth?state=fresh',
    });
    mocks.getServicesService.mockResolvedValue({
      postConnect,
      postVerify: mocks.postVerify,
    });
    mocks.postVerify.mockRejectedValueOnce({
      errors: [
        {
          code: 'youtube_channel_missing',
          detail:
            'No YouTube channel was found for the selected Google account.',
          status: '400',
          title: 'No YouTube channel found',
        },
      ],
    });
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    renderCallback('youtube');

    expect(await screen.findByText('No YouTube channel found')).toBeVisible();
    expect(
      screen.getByText(
        'No YouTube channel was found for the Google account you selected. Restart authorization and choose the YouTube channel or Brand Account, not only the Google identity.',
      ),
    ).toBeVisible();
    expect(
      screen.queryByText('Failed to verify your account. Please try again.'),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Restart authorization' }),
    );

    await waitFor(() => {
      expect(postConnect).toHaveBeenCalledWith({
        brandId,
        credentialId,
      });
    });
    expect(mocks.postVerify).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith(
      'https://accounts.google.com/o/oauth2/v2/auth?state=fresh&return_to=%2Fsettings%2Fpublishing',
      '_self',
    );
    const logged = JSON.stringify(mocks.loggerError.mock.calls);
    expect(logged).not.toContain('code-1');
    expect(logged).not.toContain('state-1');
  });

  it.each([
    [
      'youtube_token_exchange_failed',
      'YouTube could not exchange this authorization. Restart the connection and try again.',
    ],
    [
      'youtube_missing_scopes',
      'YouTube did not grant the permissions this connection needs. Restart authorization and accept the requested access.',
    ],
    [
      'youtube_provider_failure',
      'YouTube could not verify this account. Restart the connection and try again.',
    ],
    [
      'youtube_state_invalid',
      'This YouTube connection session is no longer valid. Restart authorization to try again.',
    ],
    [
      'youtube_access_denied',
      'Authorization was denied. You can try connecting again.',
    ],
    ['youtube_unknown', 'Failed to verify your account. Please try again.'],
  ])(
    'keeps YouTube %s distinct from a missing channel',
    async (code, message) => {
      mocks.postVerify.mockRejectedValueOnce({
        errors: [
          {
            code,
            detail: `secret code=code-1 state=state-1 token=yt_access`,
            status: '400',
            title: 'Provider detail',
          },
        ],
      });

      renderCallback('youtube');

      expect(await screen.findByText(message)).toBeVisible();
      expect(
        screen.queryByText('No YouTube channel found'),
      ).not.toBeInTheDocument();
      expect(screen.queryByText(/code-1/)).not.toBeInTheDocument();
      expect(screen.queryByText(/yt_access/)).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Restart authorization' }),
      ).toBeVisible();
      expect(
        screen.queryByRole('button', { name: 'Try again' }),
      ).not.toBeInTheDocument();
    },
  );

  it('shows the Instagram account picker instead of redirecting when the connection needs selection', async () => {
    mocks.postVerify.mockResolvedValue({
      id: 'credential-ambiguous',
      isConnected: false,
      needsAccountSelection: true,
    });

    renderCallback('instagram');

    await waitFor(() => {
      expect(screen.getByTestId('instagram-account-selector')).toBeVisible();
    });
    expect(mockInstagramAccountSelector).toHaveBeenCalledWith(
      expect.objectContaining({ credentialId: 'credential-ambiguous' }),
    );
    expect(screen.queryByText('Instagram Connected')).not.toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('shows the Google Business location picker, not the Instagram one, when the account has several locations', async () => {
    mocks.postVerify.mockResolvedValue({
      id: 'credential-locations',
      isConnected: false,
      needsAccountSelection: true,
    });

    renderCallback('google-business');

    expect(
      await screen.findByTestId('google-business-location-selector'),
    ).toHaveTextContent('credential-locations');
    expect(
      screen.queryByTestId('instagram-account-selector'),
    ).not.toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('names the location once a single-location Google account connects at once', async () => {
    mocks.postVerify.mockResolvedValue({
      externalName: 'Corner Cafe',
      id: 'credential-1',
      isConnected: true,
    });

    renderCallback('google-business');

    expect(await screen.findByText('Google Business Connected')).toBeVisible();
    expect(screen.getByText('Corner Cafe')).toBeVisible();
  });

  it('aborts without saving and returns to the connect origin when the operator cancels account selection', async () => {
    const brandId = '11111111-1111-4111-8111-111111111111';
    window.sessionStorage.setItem(
      'oauth_connect_context',
      JSON.stringify({ brandId }),
    );
    mocks.postVerify.mockResolvedValue({
      id: 'credential-ambiguous',
      isConnected: false,
      needsAccountSelection: true,
    });

    renderCallback('instagram');

    fireEvent.click(await screen.findByText('cancel-selection'));

    expect(mocks.navigate).toHaveBeenCalledWith('/settings/publishing');
    expect(window.sessionStorage.getItem('oauth_connect_context')).toBeNull();
    expect(screen.queryByText('Instagram Connected')).not.toBeInTheDocument();
  });

  it('completes the redirect once the operator confirms a selected Instagram account', async () => {
    mocks.postVerify.mockResolvedValue({
      id: 'credential-ambiguous',
      isConnected: false,
      needsAccountSelection: true,
    });

    renderCallback('instagram');

    const confirmButton = await screen.findByText('confirm-selection');
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(screen.getByText('Instagram Connected')).toBeVisible();
    });
    expect(clearClientProtectedBootstrapCache).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledWith('/settings/publishing');
  });

  it('does not show the picker for an unconnected credential the server has not flagged for selection', async () => {
    // isConnected: false alone is not the signal — a lapsed token or a
    // never-completed OAuth attempt looks the same and has no selection
    // waiting. Only the explicit needsAccountSelection field triggers it.
    mocks.postVerify.mockResolvedValue({
      id: 'credential-1',
      isConnected: false,
      needsAccountSelection: false,
    });

    renderCallback('youtube');

    await waitFor(() => {
      expect(screen.getByText('YouTube Connected')).toBeVisible();
    });
    expect(
      screen.queryByTestId('instagram-account-selector'),
    ).not.toBeInTheDocument();
  });
});
