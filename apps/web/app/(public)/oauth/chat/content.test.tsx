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
  claimApprovedAccount: vi.fn(),
  code: '',
  confirm: vi.fn(),
  isSignedIn: true,
  readChallenge: vi.fn(),
  replace: vi.fn(),
  state: '',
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
    claimApprovedAccount: state.claimApprovedAccount,
    confirm: state.confirm,
    readChallenge: state.readChallenge,
  }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: state.replace }),
  useSearchParams: () =>
    new URLSearchParams({
      code: state.code,
      ...(state.state ? { state: state.state } : {}),
    }),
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
    state.state = '';
    state.isSignedIn = true;
    state.claimApprovedAccount.mockReset().mockResolvedValue(undefined);
    state.replace.mockReset();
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
    [
      412,
      'Reconnect Slack from one of your brands in this Slack workspace so Genfeed can chat with you there, then connect again.',
    ],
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

  describe('back from Discord', () => {
    beforeEach(() => {
      state.code = 'discord-code';
      state.state = CODE;
      state.readChallenge.mockResolvedValue({
        expiresAt: '2026-12-20T12:00:00.000Z',
        organizationLabel: 'Acme',
        platform: CredentialPlatform.DISCORD,
        sender: { label: 'Ada' },
      });
    });

    it('names the Discord account that approved, then connects only on request', async () => {
      renderPage();

      expect(await screen.findByText('Ada')).toBeVisible();
      expect(state.claimApprovedAccount).toHaveBeenCalledWith(
        CODE,
        'discord-code',
      );
      expect(state.readChallenge).toHaveBeenCalledWith(CODE, expect.anything());
      expect(state.replace).toHaveBeenCalledWith(`/oauth/chat?code=${CODE}`);
      expect(state.confirm).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Connect account' }));

      expect(await screen.findByText('Account connected')).toBeVisible();
      expect(state.confirm).toHaveBeenCalledWith(CODE);
    });

    it('reads the link only after Discord named the account', async () => {
      state.claimApprovedAccount.mockReturnValue(new Promise(() => undefined));
      renderPage();

      expect(await screen.findByText('Checking the link')).toBeVisible();
      expect(state.readChallenge).not.toHaveBeenCalled();
    });

    it('keeps both codes through sign-in', () => {
      state.isSignedIn = false;
      renderPage();

      expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
        'href',
        `/login?callbackUrl=${encodeURIComponent(
          `/oauth/chat?code=discord-code&state=${CODE}`,
        )}`,
      );
      expect(state.claimApprovedAccount).not.toHaveBeenCalled();
    });

    it.each([
      ['the person declined in Discord', () => (state.code = '')],
      [
        'a spent link',
        () => state.claimApprovedAccount.mockRejectedValue(failure(404)),
      ],
    ])('says the link no longer works when %s', async (_name, arrange) => {
      arrange();
      renderPage();

      expect(
        await screen.findByText(
          'Links work once and for a short time. Connect the app again from your personal settings in Genfeed.',
        ),
      ).toBeVisible();
      expect(state.readChallenge).not.toHaveBeenCalled();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('offers another try when Discord did not answer', async () => {
      state.claimApprovedAccount.mockRejectedValueOnce(failure(502));
      renderPage();

      fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

      expect(await screen.findByText('Ada')).toBeVisible();
      expect(state.claimApprovedAccount).toHaveBeenCalledTimes(2);
    });
  });
});
