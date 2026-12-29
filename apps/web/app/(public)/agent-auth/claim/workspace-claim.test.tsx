// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AgentAuthClaimPage from './page';

const SESSION = 'cs_test_workspace_claim';
const CLAIM_URL = 'https://api.genfeed.ai/v1/agent/auth/signup/claim';
const READY = {
  email: 'p***@example.com',
  scopes: ['posts:create', 'images:create'],
  status: 'ready',
  workspace_name: 'Acme',
};

const identity = vi.hoisted(() => ({
  isSignedIn: false,
  search: '',
}));
const fetchMock = vi.fn<typeof fetch>();

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    getToken: async () => 'person-token',
    isLoaded: true,
    isSignedIn: identity.isSignedIn,
  }),
}));
vi.mock('@hooks/auth/use-auth-user/use-auth-user', () => ({
  useAuthUser: () => ({
    user: identity.isSignedIn
      ? { primaryEmailAddress: { emailAddress: 'payer@example.com' } }
      : null,
  }),
}));
vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: { apiEndpoint: 'https://api.genfeed.ai/v1' },
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/agent-auth/claim',
  useSearchParams: () => new URLSearchParams(identity.search),
}));
vi.mock('@/components/layouts/auth/AuthFormLayout', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

/** Answers each claim route with its own response. */
function answer(routes: Record<string, () => Response>) {
  fetchMock.mockImplementation(async (url) => {
    const respond = routes[String(url).replace(`${CLAIM_URL}/`, '')];
    if (!respond) {
      throw new Error(`Unexpected request: ${String(url)}`);
    }
    return respond();
  });
}

function renderPage() {
  return render(<AgentAuthClaimPage />, {
    wrapper: queryClientWrapper(createTestQueryClient()),
  });
}

describe('workspace claim page', () => {
  beforeEach(() => {
    identity.isSignedIn = false;
    identity.search = `session=${SESSION}`;
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('says nothing was paid after a cancelled checkout', () => {
    identity.search = 'payment=cancelled';
    renderPage();

    expect(screen.getByText('Payment cancelled')).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the sign-in link only when the person asks for it', async () => {
    answer({
      email: () => json({ email: READY.email }),
      inspect: () => json(READY),
    });
    renderPage();

    const send = await screen.findByRole('button', {
      name: 'Send sign-in link',
    });
    expect(screen.getByText(/p\*\*\*@example\.com/)).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(send);

    expect(await screen.findByText('Check your email')).toBeVisible();
    const [url, init] = fetchMock.mock.calls[1] ?? [];
    expect(url).toBe(`${CLAIM_URL}/email`);
    expect(JSON.parse(String(init?.body))).toEqual({
      checkout_session: SESSION,
    });
  });

  it('keeps the send button when the link could not be sent', async () => {
    answer({
      email: () => json({ error: 'temporarily_unavailable' }, 503),
      inspect: () => json(READY),
    });
    renderPage();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Send sign-in link' }),
    );

    expect(await screen.findByText(/could not send the link/)).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Send sign-in link' }),
    ).toBeEnabled();
  });

  it('points to the latest link once no more can be sent', async () => {
    answer({
      email: () => json({ error: 'invalid_request' }, 400),
      inspect: () => json(READY),
    });
    renderPage();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Send sign-in link' }),
    );

    expect(await screen.findByText(/Use the latest one/)).toBeVisible();
    expect(screen.queryByText(/try again/)).not.toBeInTheDocument();
  });

  it.each([
    { bonusCopy: true, hasLoginBonus: true },
    { bonusCopy: false, hasLoginBonus: false },
  ])(
    'hands the workspace over, bonus given: $hasLoginBonus',
    async ({ bonusCopy, hasLoginBonus }) => {
      identity.isSignedIn = true;
      answer({
        complete: () =>
          json({
            has_login_bonus: hasLoginBonus,
            status: 'claimed',
            workspace_path: '/acme/~/agent/new',
          }),
        inspect: () => json(READY),
      });
      renderPage();

      expect(await screen.findByText('Take over Acme')).toBeVisible();
      expect(screen.getByText('images:create')).toBeVisible();
      expect(screen.getByText(/payer@example\.com/)).toBeVisible();
      expect(screen.queryByText(/\$5/)).not.toBeInTheDocument();

      fireEvent.click(
        screen.getByRole('button', { name: 'Take over workspace' }),
      );

      expect(
        await screen.findByRole('link', { name: 'Open workspace' }),
      ).toHaveAttribute('href', '/acme/~/agent/new');
      expect(screen.queryByText(/\$5 of usage/) !== null).toBe(bonusCopy);
      const headers = fetchMock.mock.calls[1]?.[1]?.headers;
      expect(headers).toMatchObject({ Authorization: 'Bearer person-token' });
    },
  );

  it('offers the link when another account is signed in', async () => {
    identity.isSignedIn = true;
    answer({
      complete: () => json({ error: 'access_denied' }, 401),
      email: () => json({ email: READY.email }),
      inspect: () => json(READY),
    });
    renderPage();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Take over workspace' }),
    );

    expect(
      await screen.findByText('Sign in with the checkout email'),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Send sign-in link' }));
    expect(await screen.findByText('Check your email')).toBeVisible();
  });

  it('says so when the workspace can no longer be taken over', async () => {
    identity.isSignedIn = true;
    answer({
      complete: () => json({ message: 'gone' }, 410),
      inspect: () => json(READY),
    });
    renderPage();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Take over workspace' }),
    );

    expect(
      await screen.findByText(/can no longer be taken over/),
    ).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows the owner is settled when the link is refused', async () => {
    let status = 'ready';
    answer({
      email: () => {
        status = 'claimed';
        return json({ error: 'invalid_grant' }, 400);
      },
      inspect: () => json({ ...READY, status }),
    });
    renderPage();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Send sign-in link' }),
    );

    expect(await screen.findByText(/already has an owner/)).toBeVisible();
  });

  it('waits for the payment and moves on by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let isPaid = false;
    answer({
      inspect: () =>
        json(isPaid ? READY : { ...READY, email: null, status: 'processing' }),
    });
    renderPage();

    expect(await screen.findByText('Confirming your payment')).toBeVisible();
    isPaid = true;
    await vi.advanceTimersByTimeAsync(8_000);

    expect(await screen.findByText('Payment received')).toBeVisible();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('sends a payment without an address to support', async () => {
    answer({ inspect: () => json({ ...READY, email: null }) });
    renderPage();

    expect(await screen.findByText(/without an email address/)).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Send sign-in link' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'support@genfeed.ai' }),
    ).toHaveAttribute('href', 'mailto:support@genfeed.ai');
  });

  it('does not offer a claimed workspace again', async () => {
    answer({ inspect: () => json({ ...READY, status: 'claimed' }) });
    renderPage();

    expect(
      await screen.findByRole('link', { name: 'Open Genfeed' }),
    ).toHaveAttribute('href', '/login');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('tells a bad link apart from a failed load', async () => {
    answer({ inspect: () => json({ error: 'invalid_claim_token' }, 400) });
    const { unmount } = renderPage();
    expect(await screen.findByText('This link does not work')).toBeVisible();
    unmount();

    let isDown = true;
    answer({ inspect: () => (isDown ? json({}, 503) : json(READY)) });
    renderPage();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    isDown = false;
    fireEvent.click(retry);
    await waitFor(() =>
      expect(screen.getByText('Payment received')).toBeVisible(),
    );
  });
});
