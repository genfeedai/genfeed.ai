// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { CredentialPlatform } from '@genfeedai/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ChatAccountLinkPage from './content';

const CODE = 'a1'.repeat(24);
const state = vi.hoisted(() => ({
  code: '',
  confirm: vi.fn(),
  isSignedIn: true,
  readChallenge: vi.fn(),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    isLoaded: true,
    isSignedIn: state.isSignedIn,
    userId: state.isSignedIn ? 'user-1' : null,
  }),
}));
vi.mock('@hooks/auth/use-auth-user/use-auth-user', () => ({
  useAuthUser: () => ({
    user: state.isSignedIn
      ? { primaryEmailAddress: { emailAddress: 'ada@example.com' } }
      : null,
  }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    confirm: state.confirm,
    readChallenge: state.readChallenge,
  }),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams({ code: state.code }),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@/components/layouts/auth/AuthFormLayout', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const failure = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), { response: { status } });

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChatAccountLinkPage />
    </QueryClientProvider>,
  );

describe('ChatAccountLinkPage', () => {
  beforeEach(() => {
    state.code = CODE;
    state.isSignedIn = true;
    state.confirm.mockReset().mockResolvedValue(undefined);
    state.readChallenge.mockReset().mockResolvedValue({
      expiresAt: '2026-12-20T12:00:00.000Z',
      organizationLabel: 'Acme',
      platform: CredentialPlatform.TELEGRAM,
      sender: { label: '@ada' },
    });
  });

  it('sends a signed-out person to sign in and back to the same link', () => {
    state.isSignedIn = false;
    renderPage();

    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      `/login?callbackUrl=${encodeURIComponent(`/oauth/chat?code=${CODE}`)}`,
    );
    expect(
      screen.queryByRole('button', { name: 'Connect account' }),
    ).not.toBeInTheDocument();
  });

  it('names the chat account and the workspace, and connects only on request', async () => {
    renderPage();

    expect(await screen.findByText('@ada')).toBeVisible();
    expect(
      screen.getByText(/Messages from this Telegram account .* in Acme/),
    ).toBeVisible();
    expect(state.confirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Connect account' }));

    expect(await screen.findByText('Account connected')).toBeVisible();
    expect(state.confirm).toHaveBeenCalledWith(CODE);
  });

  it.each([
    ['a malformed code', () => (state.code = 'nope')],
    ['a spent code', () => state.readChallenge.mockRejectedValue(failure(404))],
  ])('says the link no longer works for %s', async (_name, arrange) => {
    arrange();
    renderPage();

    expect(await screen.findByText('This link no longer works')).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('offers another try when the link did not load', async () => {
    state.readChallenge.mockRejectedValueOnce(failure(503));
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Is this your chat account?')).toBeVisible();
  });

  it.each([
    [404, 'This link no longer works'],
    [
      409,
      '@ada is connected to another Genfeed account or workspace. Send /unlink in the chat first.',
    ],
    [403, 'You are not an active member of this workspace.'],
    [500, 'The account was not connected. Try again.'],
  ])('explains a %i answer to confirming', async (status, message) => {
    state.confirm.mockRejectedValue(failure(status));
    renderPage();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Connect account' }),
    );

    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByText('Account connected')).not.toBeInTheDocument();
  });
});
