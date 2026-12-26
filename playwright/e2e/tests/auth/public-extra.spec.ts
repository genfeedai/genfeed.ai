import {
  APP_ROUTES,
  getSettingsLandingPath,
} from '@genfeedai/contracts/constants';
import { expect, test } from '../../fixtures/auth.fixture';
import { assertRouteRenders } from '../../utils/route-assertions';

/**
 * Public + Managed-Credits Route Coverage
 *
 * Covers the unauthenticated public routes and the authenticated
 * managed-credits success screen. Public routes must render without bouncing
 * to login. Retired routes that now gate get their own redirect assertion.
 */

test.describe('Public Routes (Unauthenticated)', () => {
  test.setTimeout(60_000);

  const routes = [
    '/sign-up',
    '/forgot-password',
    '/reset-password',
    '/agent-auth/claim',
    '/oauth/consent',
  ];

  for (const route of routes) {
    test(`renders ${route}`, async ({ unauthenticatedPage }) => {
      await assertRouteRenders(unauthenticatedPage, route);
    });
  }

  test('retired request-access redirects to login', async ({
    unauthenticatedPage,
  }) => {
    await unauthenticatedPage.goto('/request-access', {
      waitUntil: 'domcontentloaded',
    });
    await expect(unauthenticatedPage).toHaveURL(/\/login/);
    expect(unauthenticatedPage.url()).toContain(
      encodeURIComponent('/request-access'),
    );
  });

  test('sign-up stays interactive', async ({ unauthenticatedPage }) => {
    await assertRouteRenders(unauthenticatedPage, APP_ROUTES.SIGN_UP);
    // The mocked app-core server has no email provider, so sign-up offers
    // email and password rather than a magic link.
    const passwordSignUp = unauthenticatedPage.getByRole('link', {
      name: 'Email & password',
    });
    await expect(passwordSignUp).toBeVisible();
    await passwordSignUp.click();
    await expect(unauthenticatedPage).toHaveURL(/\/sign-up\/password(?:\?|$)/);
    await expect(
      unauthenticatedPage.getByRole('button', { name: 'Create account' }),
    ).toBeVisible();
  });

  test('forgot-password stays interactive', async ({ unauthenticatedPage }) => {
    await assertRouteRenders(unauthenticatedPage, APP_ROUTES.FORGOT_PASSWORD);
    await unauthenticatedPage.getByLabel('Email').fill('qa@example.com');
    const sendLink = unauthenticatedPage.getByRole('button', {
      name: 'Send link',
    });
    await expect(sendLink).toBeEnabled();
    await sendLink.click();
    await expect(unauthenticatedPage).not.toHaveURL(/\/login/);
    expect(new URL(unauthenticatedPage.url()).pathname).toBe(
      '/forgot-password',
    );
    await expect(
      unauthenticatedPage.getByText(/check your email|reset your password/i),
    ).toBeVisible();
  });

  test('agent-auth claim stays interactive', async ({
    unauthenticatedPage,
  }) => {
    const claimAttemptToken = 'a'.repeat(32);
    const claimPath = `/agent-auth/claim?claim_attempt_token=${claimAttemptToken}`;
    await assertRouteRenders(unauthenticatedPage, claimPath);
    const signIn = unauthenticatedPage.getByRole('link', {
      name: 'Sign In',
    });
    await expect(signIn).toBeVisible();
    await signIn.click();
    await expect(unauthenticatedPage).toHaveURL(/\/login/);
    expect(unauthenticatedPage.url()).toContain(
      encodeURIComponent(`/agent-auth/claim?claim_attempt_token=`),
    );
  });
});

test.describe('Connect (Authenticated)', () => {
  test.setTimeout(60_000);

  test('opens Settings as a modal over the agent conversation', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      getSettingsLandingPath('organization/agent-connections'),
    );
    await expect(authenticatedPage.getByTestId('settings-modal')).toBeVisible();
  });
});

test.describe('Managed Credits (Authenticated)', () => {
  test.setTimeout(60_000);

  test('renders /managed-credits/success', async ({ authenticatedPage }) => {
    await assertRouteRenders(
      authenticatedPage,
      APP_ROUTES.MANAGED_CREDITS_SUCCESS,
    );
  });

  test('managed-credits success stays interactive', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      APP_ROUTES.MANAGED_CREDITS_SUCCESS,
    );
    // No Stripe session_id in the URL: the page explains the missing checkout
    // instead of offering the managed key.
    await expect(
      authenticatedPage.getByRole('heading', { name: 'Managed credits ready' }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Provisioning result not ready'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Missing Stripe checkout session.'),
    ).toBeVisible();
  });
});
