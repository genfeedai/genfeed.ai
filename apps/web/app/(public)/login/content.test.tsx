import '@testing-library/jest-dom/vitest';
import MagicLinkLoginPage from '@app/(public)/login/magic-link/page';
import AppLoginPage from '@app/(public)/login/page';
import PasswordLoginPage from '@app/(public)/login/password/page';
import { readConversationComposerDraft } from '@genfeedai/agent/stores/conversation-composer-draft.store';
import {
  getSignedOutMessageContinuation,
  keepSignedOutMessage,
  moveSignedOutMessageToDraft,
} from '@genfeedai/agent/stores/signed-out-message.store';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readGoogleSignInAvailableFromEnv } from '@/lib/runtime-config/google-sign-in-availability';
import { createRuntimeAuthConfigSource } from '@/lib/runtime-config/runtime-config-source';
import LoginPage from './content';
import LoginBetterAuth from './login-better-auth';

const authClientMocks = vi.hoisted(() => ({
  email: vi.fn(),
  getSession: vi.fn(),
  isMagicLinkAvailable: vi.fn(),
  magicLink: vi.fn(),
  social: vi.fn(),
}));

const desktopRuntimeMocks = vi.hoisted(() => ({
  eventOrder: [] as string[],
  completeWithCode: vi.fn(),
  getDesktopBridge: vi.fn(),
  login: vi.fn(),
  onDidChangeSession: vi.fn(),
  onDidChangeSignInProgress: vi.fn(),
  unsubscribe: vi.fn(),
}));

let desktopSessionChangeCallback: ((session: object | null) => void) | null =
  null;
let signInProgressCallback:
  | ((progress: { status: string; message?: string }) => void)
  | null = null;

vi.mock('@genfeedai/auth-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/auth-client')>()),
  getSession: authClientMocks.getSession,
  isMagicLinkAvailable: authClientMocks.isMagicLinkAvailable,
  signIn: {
    email: authClientMocks.email,
    magicLink: authClientMocks.magicLink,
    social: authClientMocks.social,
  },
}));

vi.mock('@/lib/desktop/runtime', () => ({
  getDesktopBridge: desktopRuntimeMocks.getDesktopBridge,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock('@/components/layouts/auth/AuthFormLayout', () => ({
  default: ({
    children,
    description,
    logoSize,
    title,
  }: {
    children: React.ReactNode;
    description?: React.ReactNode;
    logoSize?: string;
    title?: string;
  }) => (
    <div data-logo-size={logoSize} data-testid="auth-form-layout">
      {title ? (
        <>
          <h1>{title}</h1>
          <p>{description}</p>
        </>
      ) : null}
      {children}
    </div>
  ),
}));

const getEmailInput = () => screen.getByRole('textbox', { name: /^Email/ });
const openCodeEntry = () =>
  fireEvent.click(
    screen.getByRole('button', { name: 'Use a sign-in code instead' }),
  );
const startDesktopSignIn = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Sign in with Genfeed' }));
const absoluteCallback = (path: string) => {
  if (path === '/') {
    return `${window.location.origin}/`;
  }

  return `${window.location.origin}/?callbackUrl=${encodeURIComponent(path)}`;
};

describe('LoginPage', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    vi.stubGlobal('__GENFEED_RUNTIME_CONFIG__', {
      isGoogleSignInAvailable: true,
    });
    authClientMocks.isMagicLinkAvailable.mockReturnValue(true);
    authClientMocks.email.mockReset();
    authClientMocks.email.mockResolvedValue({});
    authClientMocks.getSession.mockReset();
    authClientMocks.getSession.mockResolvedValue({
      data: { session: { id: 'browser-session' } },
      error: null,
    });
    authClientMocks.magicLink.mockReset();
    authClientMocks.magicLink.mockResolvedValue({});
    authClientMocks.social.mockReset();
    authClientMocks.social.mockResolvedValue({});
    desktopRuntimeMocks.eventOrder.length = 0;
    desktopRuntimeMocks.completeWithCode.mockReset();
    desktopRuntimeMocks.completeWithCode.mockResolvedValue(undefined);
    desktopRuntimeMocks.getDesktopBridge.mockReset();
    desktopRuntimeMocks.login.mockReset();
    desktopRuntimeMocks.login.mockImplementation(async () => {
      desktopRuntimeMocks.eventOrder.push('login');
    });
    desktopRuntimeMocks.onDidChangeSession.mockReset();
    desktopRuntimeMocks.onDidChangeSession.mockImplementation(
      (callback: (session: object | null) => void) => {
        desktopRuntimeMocks.eventOrder.push('subscribe');
        desktopSessionChangeCallback = callback;
        return desktopRuntimeMocks.unsubscribe;
      },
    );
    desktopRuntimeMocks.unsubscribe.mockReset();
    desktopSessionChangeCallback = null;
    signInProgressCallback = null;
    desktopRuntimeMocks.onDidChangeSignInProgress.mockReset();
    desktopRuntimeMocks.onDidChangeSignInProgress.mockImplementation(
      (callback: NonNullable<typeof signInProgressCallback>) => {
        signInProgressCallback = callback;
        return vi.fn();
      },
    );
    desktopRuntimeMocks.getDesktopBridge.mockReturnValue({
      auth: {
        completeWithCode: desktopRuntimeMocks.completeWithCode,
        login: desktopRuntimeMocks.login,
        onDidChangeSession: desktopRuntimeMocks.onDidChangeSession,
        onDidChangeSignInProgress:
          desktopRuntimeMocks.onDidChangeSignInProgress,
      },
    });
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', undefined);
    window.history.replaceState({}, '', '/login');
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
      writable: true,
    });
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([
    { clientId: undefined, clientSecret: undefined, available: false },
    { clientId: 'test-client-id', clientSecret: undefined, available: false },
    {
      clientId: undefined,
      clientSecret: 'test-client-secret',
      available: false,
    },
    { clientId: ' ', clientSecret: 'test-client-secret', available: false },
    { clientId: 'test-client-id', clientSecret: ' ', available: false },
    {
      clientId: ' test-client-id ',
      clientSecret: ' test-client-secret ',
      available: true,
    },
  ])(
    'offers Google only with the runtime credential pair: $available',
    ({ clientId, clientSecret, available }) => {
      vi.stubEnv('GOOGLE_OAUTH_CLIENT_ID', clientId);
      vi.stubEnv('GOOGLE_OAUTH_CLIENT_SECRET', clientSecret);
      const source = createRuntimeAuthConfigSource(
        true,
        true,
        readGoogleSignInAvailableFromEnv(),
      );
      new Function('globalThis', source)(globalThis);

      render(<LoginPage />);

      expect(Boolean(screen.queryByRole('button', { name: 'Google' }))).toBe(
        available,
      );
      expect(
        screen.getByRole('link', { name: 'Email & password' }),
      ).toBeVisible();
      expect(screen.getByRole('link', { name: 'Magic Link' })).toBeVisible();
      expect(authClientMocks.social).not.toHaveBeenCalled();
    },
  );

  it('keeps Google hidden when no runtime capability was reported', () => {
    vi.stubGlobal('__GENFEED_RUNTIME_CONFIG__', undefined);
    render(<LoginPage />);
    expect(screen.queryByRole('button', { name: 'Google' })).toBeNull();
  });

  it('offers configured Google independently of Magic Link availability', () => {
    authClientMocks.isMagicLinkAvailable.mockReturnValue(false);
    render(<LoginPage />);
    expect(screen.getByRole('button', { name: 'Google' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Magic Link' })).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Email & password' }),
    ).toBeVisible();
  });

  it('hides Google when the deployment has no Google OAuth credentials', () => {
    vi.stubGlobal('__GENFEED_RUNTIME_CONFIG__', {
      isGoogleSignInAvailable: false,
    });

    render(<LoginPage />);

    expect(screen.queryByRole('button', { name: 'Google' })).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Email & password' }),
    ).toHaveAttribute('href', '/login/password');
  });

  it('renders the Better Auth sign-in chooser', () => {
    render(<LoginPage />);

    expect(screen.getByTestId('auth-form-layout')).toBeInTheDocument();
    expect(screen.getByTestId('auth-form-layout')).toHaveAttribute(
      'data-logo-size',
      'compact',
    );
    expect(
      screen.getByRole('heading', { name: 'Welcome back' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /^Email/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Google' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Sign in with GitHub' }),
    ).toBeNull();
    expect(screen.getByRole('link', { name: 'Magic Link' })).toHaveAttribute(
      'href',
      '/login/magic-link',
    );
    expect(
      screen.getByRole('link', {
        name: 'Email & password',
      }),
    ).toHaveAttribute('href', '/login/password');
    expect(desktopRuntimeMocks.getDesktopBridge).not.toHaveBeenCalled();
  });

  it('locks every chooser action while the old session is being removed (#10933)', async () => {
    render(<LoginBetterAuth isActionsDisabled mode="chooser" />);

    expect(screen.getByRole('button', { name: 'Google' })).toBeDisabled();
    for (const name of ['Magic Link', 'Email & password', 'Sign up']) {
      const link = screen.getByRole('link', { name });
      expect(link).toHaveAttribute('aria-disabled', 'true');
      expect(link).toHaveAttribute('tabindex', '-1');
    }

    fireEvent.click(screen.getByRole('button', { name: 'Google' }));
    expect(authClientMocks.social).not.toHaveBeenCalled();
  });

  it.each([
    ['accepted', 'Invitation accepted. Sign in to continue'],
    ['already-accepted', 'This invitation was already accepted'],
    ['expired', 'This invitation has expired'],
    ['revoked', 'This invitation was revoked'],
    ['invalid', 'This invitation link is invalid'],
  ])('shows a recoverable %s invitation notice', (outcome, message) => {
    window.history.replaceState({}, '', `/login?invitation=${outcome}`);

    render(<LoginPage />);

    expect(screen.getByText(new RegExp(message, 'i'))).toBeVisible();
    expect(screen.getByRole('link', { name: 'Magic Link' })).toBeVisible();
  });

  it('renders the desktop surface from the browser runtime config', () => {
    window.history.replaceState({}, '', '/login');

    vi.stubGlobal('__GENFEED_RUNTIME_CONFIG__', { clientSurface: 'desktop' });
    render(<LoginPage />);

    expect(
      screen.getByRole('heading', { name: 'Connect to Genfeed' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Welcome back' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it.each([
    { ui: <AppLoginPage />, pathname: '/login' },
    { ui: <PasswordLoginPage />, pathname: '/login/password' },
    {
      ui: <MagicLinkLoginPage />,
      pathname: '/login/magic-link',
    },
  ])(
    'renders the desktop sign-in surface for $pathname',
    ({ ui, pathname }) => {
      vi.stubGlobal('__GENFEED_RUNTIME_CONFIG__', { clientSurface: 'desktop' });
      window.history.replaceState({}, '', pathname);

      render(ui);

      expect(
        screen.getByRole('heading', { name: 'Connect to Genfeed' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Sign in with Genfeed' }),
      ).toBeEnabled();
      expect(screen.queryByText(/local workspace/i)).not.toBeInTheDocument();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/Password/)).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Send link' }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Google' }),
      ).not.toBeInTheDocument();
    },
  );

  it('hands the continuation to the desktop shell sign-in (#6276)', async () => {
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
    const consent = '/oauth/consent?client_id=c1&state=s1';
    window.history.replaceState(
      {},
      '',
      `/login?callbackUrl=${encodeURIComponent(consent)}`,
    );
    render(<LoginPage />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Sign in with Genfeed' }),
    );

    await waitFor(() => {
      expect(desktopRuntimeMocks.login).toHaveBeenCalledWith(consent);
    });
  });

  it('subscribes before opening the system browser and can return to idle', async () => {
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
    render(<LoginPage />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Sign in with Genfeed' }),
    );

    await waitFor(() => {
      expect(desktopRuntimeMocks.login).toHaveBeenCalledOnce();
    });
    expect(desktopRuntimeMocks.eventOrder).toEqual(['subscribe', 'login']);
    expect(screen.getByText('Waiting for the browser…')).toBeVisible();
    expect(screen.queryByLabelText('Sign-in code')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(
      screen.getByRole('button', { name: 'Sign in with Genfeed' }),
    ).toBeEnabled();
  });

  it('submits a pasted browser code to the desktop bridge', async () => {
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
    render(<LoginPage />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Sign in with Genfeed' }),
    );

    await waitFor(() => {
      expect(desktopRuntimeMocks.login).toHaveBeenCalledOnce();
    });

    openCodeEntry();
    const codeInput = screen.getByLabelText('Sign-in code');
    fireEvent.change(codeInput, { target: { value: ' desktop-code ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue with code' }));

    await waitFor(() => {
      expect(desktopRuntimeMocks.completeWithCode).toHaveBeenCalledWith(
        'desktop-code',
      );
    });
  });

  it('shows the inner desktop error instead of the Electron IPC wrapper', async () => {
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
    desktopRuntimeMocks.completeWithCode.mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'desktop:auth:completeWithCode': Error: Sign-in expired. Click Sign in with Genfeed, then paste the new code from that browser tab.",
      ),
    );
    render(<LoginPage />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Sign in with Genfeed' }),
    );
    await waitFor(() => {
      expect(desktopRuntimeMocks.login).toHaveBeenCalledOnce();
    });

    openCodeEntry();
    fireEvent.change(screen.getByLabelText('Sign-in code'), {
      target: { value: 'stale-code' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue with code' }));

    expect(
      await screen.findByText(
        'Sign-in expired. Click Sign in with Genfeed, then paste the new code from that browser tab.',
      ),
    ).toBeVisible();
    expect(
      screen.queryByText(/Error invoking remote method/),
    ).not.toBeInTheDocument();
  });

  it('unsubscribes from desktop session changes on unmount', () => {
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
    const { unmount } = render(<LoginPage />);

    expect(desktopRuntimeMocks.onDidChangeSession).toHaveBeenCalledOnce();

    unmount();

    expect(desktopRuntimeMocks.unsubscribe).toHaveBeenCalledOnce();
  });

  it('replaces the waiting screen as soon as the browser hands back', () => {
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
    render(<LoginPage />);
    startDesktopSignIn();
    openCodeEntry();

    act(() => signInProgressCallback?.({ status: 'signing-in' }));

    expect(
      screen.getByRole('heading', { name: 'Signing you in' }),
    ).toBeVisible();
    expect(screen.queryByLabelText('Sign-in code')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('leaves the loading state with the reason and a way to retry', () => {
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
    render(<LoginPage />);
    startDesktopSignIn();

    act(() => signInProgressCallback?.({ status: 'signing-in' }));
    act(() =>
      signInProgressCallback?.({
        message: 'Desktop sign-in was cancelled or denied.',
        status: 'failed',
      }),
    );

    expect(
      screen.getByText('Desktop sign-in was cancelled or denied.'),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Sign in with Genfeed' }),
    ).toBeEnabled();
  });

  it('stops loading when the shell never opens the app', () => {
    vi.useFakeTimers();
    try {
      vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
      render(<LoginPage />);
      startDesktopSignIn();
      act(() => signInProgressCallback?.({ status: 'signing-in' }));

      act(() => vi.advanceTimersByTime(60_000));

      expect(screen.getByText(/Sign-in is taking too long/)).toBeVisible();
      expect(
        screen.getByRole('button', { name: 'Sign in with Genfeed' }),
      ).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives a new attempt its own time limit', () => {
    vi.useFakeTimers();
    try {
      vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
      render(<LoginPage />);
      startDesktopSignIn();
      act(() => signInProgressCallback?.({ status: 'signing-in' }));
      act(() => vi.advanceTimersByTime(40_000));
      act(() =>
        signInProgressCallback?.({ message: 'Try again.', status: 'failed' }),
      );
      startDesktopSignIn();
      act(() => signInProgressCallback?.({ status: 'signing-in' }));

      act(() => vi.advanceTimersByTime(40_000));

      expect(
        screen.getByRole('heading', { name: 'Signing you in' }),
      ).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  describe('in a shell without sign-in progress', () => {
    beforeEach(() => {
      vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
      desktopRuntimeMocks.getDesktopBridge.mockReturnValue({
        auth: {
          completeWithCode: desktopRuntimeMocks.completeWithCode,
          login: desktopRuntimeMocks.login,
          onDidChangeSession: desktopRuntimeMocks.onDidChangeSession,
        },
      });
    });

    // Every shell announces a session change without the session itself.
    it('shows the loading state once the window is signed in', async () => {
      render(<LoginPage />);
      startDesktopSignIn();

      act(() => desktopSessionChangeCallback?.(null));

      expect(
        await screen.findByRole('heading', { name: 'Signing you in' }),
      ).toBeVisible();
    });

    it('keeps waiting while the window is not signed in', async () => {
      authClientMocks.getSession.mockResolvedValue({ data: null, error: null });
      render(<LoginPage />);
      startDesktopSignIn();

      await act(async () => desktopSessionChangeCallback?.(null));

      expect(screen.getByText('Waiting for the browser…')).toBeVisible();
    });

    it('stays on the start screen when the sign-in was cancelled meanwhile', async () => {
      let confirm: (value: object) => void = () => undefined;
      authClientMocks.getSession.mockReturnValue(
        new Promise((resolve) => {
          confirm = resolve;
        }),
      );
      render(<LoginPage />);
      startDesktopSignIn();
      act(() => desktopSessionChangeCallback?.(null));
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));

      await act(async () => confirm({ data: { session: { id: 's' } } }));

      expect(
        screen.getByRole('button', { name: 'Sign in with Genfeed' }),
      ).toBeEnabled();
    });
  });

  it('renders a disabled desktop state when the bridge is unavailable', () => {
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
    desktopRuntimeMocks.getDesktopBridge.mockReturnValue(null);

    render(<LoginPage />);

    expect(
      screen.getByRole('button', { name: 'Sign in with Genfeed' }),
    ).toBeDisabled();
    expect(
      screen.getByText(/desktop bridge could not be loaded/i),
    ).toBeVisible();
  });

  it.each([
    ['the web', undefined],
    ['the desktop app', '1'],
  ])(
    'keeps a signed-out message only for the visitor who typed it on %s',
    (_surface, desktopShell) => {
      vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', desktopShell);
      window.sessionStorage.clear();
      const id = keepSignedOutMessage('Make a reel') ?? '';
      const query = new URLSearchParams({
        callbackUrl: getSignedOutMessageContinuation(id),
      });
      window.history.replaceState({}, '', '/login');
      const otherTab = render(<LoginPage />);
      moveSignedOutMessageToDraft('acme:new:0');
      expect(readConversationComposerDraft('acme:new:0').plainText).toBe('');
      otherTab.unmount();

      window.history.replaceState({}, '', `/login?${query}`);
      render(<LoginPage />);
      moveSignedOutMessageToDraft('acme:new:0');
      expect(readConversationComposerDraft('acme:new:0').plainText).toBe(
        'Make a reel',
      );
    },
  );

  it.each(['chooser', 'magic-link', 'password'] as const)(
    'returns to the pending permission after %s sign-in',
    async (mode) => {
      const callbackUrl =
        '/acme/studio/agent/thread-1?permissionRequest=perm_1';
      window.history.replaceState(
        {},
        '',
        `/login?${new URLSearchParams({ callbackUrl })}`,
      );
      render(<LoginBetterAuth mode={mode} />);
      if (mode !== 'chooser')
        fireEvent.change(getEmailInput(), {
          target: { value: 'member@example.com' },
        });
      if (mode === 'password')
        fireEvent.change(screen.getByLabelText(/^Password/), {
          target: { value: 'password for test' },
        });
      const method = {
        chooser: { name: 'Google', signIn: authClientMocks.social },
        'magic-link': { name: 'Send link', signIn: authClientMocks.magicLink },
        password: { name: 'Sign in', signIn: authClientMocks.email },
      }[mode];
      fireEvent.click(screen.getByRole('button', { name: method.name }));
      await waitFor(() =>
        expect(method.signIn).toHaveBeenCalledWith(
          expect.objectContaining({
            callbackURL: absoluteCallback(callbackUrl),
          }),
        ),
      );
    },
  );

  it('preserves callbackUrl across chooser links', () => {
    window.history.replaceState(
      {},
      '',
      '/login?callbackUrl=%2Foauth%2Fcli%3Fport%3D4321',
    );

    render(<LoginPage />);

    expect(screen.getByRole('link', { name: 'Magic Link' })).toHaveAttribute(
      'href',
      '/login/magic-link?callbackUrl=%2Foauth%2Fcli%3Fport%3D4321',
    );
    expect(
      screen.getByRole('link', {
        name: 'Email & password',
      }),
    ).toHaveAttribute(
      'href',
      '/login/password?callbackUrl=%2Foauth%2Fcli%3Fport%3D4321',
    );
  });

  it('sends every path to an embedding page callback (#6268)', async () => {
    const consent = '/oauth/consent?client_id=oauth_client&state=s1';
    render(
      <LoginBetterAuth
        callbackURL={consent}
        description="Sign in or create a free account."
        title="Connect Claude to Genfeed"
      />,
    );
    const encoded = `callbackUrl=${encodeURIComponent(consent)}`;

    expect(screen.getByText('Connect Claude to Genfeed')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Magic Link' })).toHaveAttribute(
      'href',
      `/login/magic-link?${encoded}`,
    );
    expect(screen.getByRole('link', { name: 'Sign up' })).toHaveAttribute(
      'href',
      `/sign-up?${encoded}`,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Google' }));
    await waitFor(() => {
      expect(authClientMocks.social).toHaveBeenCalledWith({
        callbackURL: absoluteCallback(consent),
        // A cancelled Google sign-in returns to the chooser for this request.
        errorCallbackURL: `${window.location.origin}/login?${encoded}`,
        provider: 'google',
      });
    });
  });

  it('starts Google for a mobile sign-in and keeps the PKCE continuation', async () => {
    const callback =
      '/oauth/cli?desktop=1&return_to=genfeed%3A%2F%2Fauth&code_challenge=c&state=s';
    window.history.replaceState({}, '', '/login?provider=google');
    render(<LoginBetterAuth callbackURL={callback} />);
    await waitFor(() =>
      expect(authClientMocks.social).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'google',
          callbackURL: absoluteCallback(callback),
        }),
      ),
    );
  });

  it('ignores an off-site embedding callback', () => {
    render(<LoginBetterAuth callbackURL="https://evil.example/steal" />);

    expect(screen.getByRole('link', { name: 'Magic Link' })).toHaveAttribute(
      'href',
      '/login/magic-link',
    );
  });

  it('shows an interrupted Google sign-in when Better Auth bounced with state_mismatch', () => {
    window.history.replaceState({}, '', '/login?error=state_mismatch');

    render(<LoginPage />);

    expect(
      screen.getByText('Google sign-in was interrupted. Please try again.'),
    ).toBeInTheDocument();
  });

  it('starts Google sign-in with the default callback URL', async () => {
    render(<LoginPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Google' }));

    await waitFor(() => {
      expect(authClientMocks.social).toHaveBeenCalledWith({
        callbackURL: absoluteCallback('/'),
        errorCallbackURL: `${window.location.origin}/login`,
        provider: 'google',
      });
    });
  });

  it('preserves callbackUrl when starting Google sign-in', async () => {
    window.history.replaceState({}, '', '/login?return_to=%2Fonboarding');

    render(<LoginPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Google' }));

    await waitFor(() => {
      expect(authClientMocks.social).toHaveBeenCalledWith({
        callbackURL: absoluteCallback('/onboarding'),
        errorCallbackURL: `${window.location.origin}/login?callbackUrl=%2Fonboarding`,
        provider: 'google',
      });
    });
  });

  it('renders the magic-link page form', () => {
    render(<LoginBetterAuth mode="magic-link" />);

    expect(
      screen.getByRole('heading', { name: 'Sign in with a magic link' }),
    ).toBeInTheDocument();
    expect(getEmailInput()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send link' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Back' })).toHaveClass(
      'h-10',
      'w-full',
    );
  });

  it('sends a magic-link sign-in with the default callback URL', async () => {
    render(<LoginBetterAuth mode="magic-link" />);

    fireEvent.change(getEmailInput(), {
      target: { value: 'user@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send link' }));

    await waitFor(() => {
      expect(authClientMocks.magicLink).toHaveBeenCalledWith({
        callbackURL: absoluteCallback('/'),
        email: 'user@example.com',
      });
    });
    expect(await screen.findByText('Check your email')).toBeInTheDocument();
  });

  it('preserves callbackUrl when requesting a magic link', async () => {
    window.history.replaceState(
      {},
      '',
      '/login/magic-link?callbackUrl=%2Foauth%2Fcli%3Fport%3D4321',
    );

    render(<LoginBetterAuth mode="magic-link" />);

    fireEvent.change(getEmailInput(), {
      target: { value: 'cli@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send link' }));

    await waitFor(() => {
      expect(authClientMocks.magicLink).toHaveBeenCalledWith({
        callbackURL: absoluteCallback('/oauth/cli?port=4321'),
        email: 'cli@example.com',
      });
    });
  });

  it('submits the email password page form', async () => {
    render(<LoginBetterAuth mode="password" />);

    fireEvent.change(getEmailInput(), {
      target: { value: 'saved@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/^Password/), {
      target: { value: 'correct horse battery staple' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(authClientMocks.email).toHaveBeenCalledWith({
        callbackURL: absoluteCallback('/'),
        email: 'saved@example.com',
        password: 'correct horse battery staple',
      });
    });
  });

  it('sends one password sign-in and keeps the button disabled while the redirect lands', async () => {
    const assign = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, assign },
    });
    authClientMocks.email.mockResolvedValue({ data: {} });

    render(<LoginBetterAuth mode="password" />);

    fireEvent.change(getEmailInput(), {
      target: { value: 'saved@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/^Password/), {
      target: { value: 'correct horse battery staple' },
    });
    const signInButton = screen.getByRole('button', { name: 'Sign in' });
    fireEvent.click(signInButton);
    fireEvent.submit(signInButton.closest('form') as HTMLFormElement);

    await waitFor(() => {
      expect(assign).toHaveBeenCalledTimes(1);
    });
    expect(authClientMocks.email).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
  });

  it('links password sign-in users to forgot password with callbackUrl preserved', () => {
    window.history.replaceState(
      {},
      '',
      '/login/password?callbackUrl=%2Foauth%2Fcli%3Fport%3D4321',
    );

    render(<LoginBetterAuth mode="password" />);

    expect(
      screen.getByRole('link', { name: 'Forgot password?' }),
    ).toHaveAttribute(
      'href',
      '/forgot-password?callbackUrl=%2Foauth%2Fcli%3Fport%3D4321',
    );
  });
  describe('sign-in failures and retry (#9742)', () => {
    it('shows a magic-link failure, then sends the link on retry', async () => {
      authClientMocks.magicLink.mockResolvedValueOnce({
        error: { message: 'Too many requests. Try again later.' },
      });
      render(<LoginBetterAuth mode="magic-link" />);

      fireEvent.change(getEmailInput(), {
        target: { value: 'user@example.com' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Send link' }));

      expect(
        await screen.findByText('Too many requests. Try again later.'),
      ).toBeVisible();
      expect(screen.getByRole('button', { name: 'Send link' })).toBeEnabled();

      fireEvent.click(screen.getByRole('button', { name: 'Send link' }));

      expect(await screen.findByText('Check your email')).toBeInTheDocument();
      expect(
        screen.queryByText('Too many requests. Try again later.'),
      ).not.toBeInTheDocument();
    });

    it('shows the magic-link fallback error when the request throws', async () => {
      authClientMocks.magicLink.mockRejectedValueOnce(new Error('offline'));
      render(<LoginBetterAuth mode="magic-link" />);

      fireEvent.change(getEmailInput(), {
        target: { value: 'user@example.com' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Send link' }));

      expect(
        await screen.findByText(
          'Failed to send sign-in link. Please try again.',
        ),
      ).toBeVisible();
    });

    it('shows a password failure, then signs in on retry', async () => {
      const assign = vi.fn();
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: { ...window.location, assign },
      });
      authClientMocks.email.mockResolvedValueOnce({
        error: { message: 'Invalid email or password' },
      });
      render(<LoginBetterAuth mode="password" />);

      fireEvent.change(getEmailInput(), {
        target: { value: 'saved@example.com' },
      });
      fireEvent.change(screen.getByLabelText(/^Password/), {
        target: { value: 'wrong' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

      expect(
        await screen.findByText('Invalid email or password'),
      ).toBeVisible();
      expect(assign).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();

      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

      await waitFor(() => {
        expect(assign).toHaveBeenCalledWith(absoluteCallback('/'));
      });
      expect(
        screen.queryByText('Invalid email or password'),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
    });

    it('shows a Google failure, then clears it on retry', async () => {
      authClientMocks.social.mockResolvedValueOnce({
        error: { message: 'Google is unavailable' },
      });
      render(<LoginPage />);

      fireEvent.click(screen.getByRole('button', { name: 'Google' }));

      expect(await screen.findByText('Google is unavailable')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Google' })).toBeEnabled();

      fireEvent.click(screen.getByRole('button', { name: 'Google' }));

      await waitFor(() => {
        expect(authClientMocks.social).toHaveBeenCalledTimes(2);
      });
      await waitFor(() => {
        expect(
          screen.queryByText('Google is unavailable'),
        ).not.toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: 'Google' })).toBeEnabled();
    });

    it('clears an interrupted Google sign-in when Google is started again', async () => {
      window.history.replaceState({}, '', '/login?error=state_mismatch');
      render(<LoginPage />);

      fireEvent.click(screen.getByRole('button', { name: 'Google' }));

      await waitFor(() => {
        expect(
          screen.queryByText(
            'Google sign-in was interrupted. Please try again.',
          ),
        ).not.toBeInTheDocument();
      });
    });

    it.each([['magic-link' as const], ['password' as const]])(
      'does not show an interrupted Google sign-in on the %s page',
      (mode) => {
        window.history.replaceState({}, '', '/login?error=state_mismatch');
        render(<LoginBetterAuth mode={mode} />);

        expect(
          screen.queryByText(
            'Google sign-in was interrupted. Please try again.',
          ),
        ).not.toBeInTheDocument();
      },
    );

    it('returns to idle when the system browser cannot be opened', async () => {
      vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
      desktopRuntimeMocks.login.mockRejectedValueOnce(new Error('denied'));
      render(<LoginPage />);

      fireEvent.click(
        screen.getByRole('button', { name: 'Sign in with Genfeed' }),
      );

      expect(
        await screen.findByText(
          'The system browser could not be opened. Please try again.',
        ),
      ).toBeVisible();
      expect(
        screen.getByRole('button', { name: 'Sign in with Genfeed' }),
      ).toBeEnabled();
      expect(screen.queryByLabelText('Sign-in code')).not.toBeInTheDocument();
    });

    it('keeps the code form after a rejected code, then submits the retried code', async () => {
      vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
      desktopRuntimeMocks.completeWithCode.mockRejectedValueOnce(
        new Error('Code expired.'),
      );
      render(<LoginPage />);

      fireEvent.click(
        screen.getByRole('button', { name: 'Sign in with Genfeed' }),
      );
      await waitFor(() => {
        expect(desktopRuntimeMocks.login).toHaveBeenCalledOnce();
      });

      openCodeEntry();
      fireEvent.change(screen.getByLabelText('Sign-in code'), {
        target: { value: 'stale-code' },
      });
      fireEvent.click(
        screen.getByRole('button', { name: 'Continue with code' }),
      );

      expect(await screen.findByText('Code expired.')).toBeVisible();
      expect(screen.getByText('Waiting for the browser…')).toBeVisible();

      fireEvent.change(screen.getByLabelText('Sign-in code'), {
        target: { value: 'fresh-code' },
      });
      fireEvent.click(
        screen.getByRole('button', { name: 'Continue with code' }),
      );

      await waitFor(() => {
        expect(desktopRuntimeMocks.completeWithCode).toHaveBeenLastCalledWith(
          'fresh-code',
        );
      });
      expect(screen.queryByText('Code expired.')).not.toBeInTheDocument();
      expect(
        screen.getByRole('heading', { name: 'Signing you in' }),
      ).toBeVisible();
    });

    it('clears a code error when the user goes back', async () => {
      vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
      desktopRuntimeMocks.completeWithCode.mockRejectedValueOnce(
        new Error('Code expired.'),
      );
      render(<LoginPage />);

      fireEvent.click(
        screen.getByRole('button', { name: 'Sign in with Genfeed' }),
      );
      await waitFor(() => {
        expect(desktopRuntimeMocks.login).toHaveBeenCalledOnce();
      });
      openCodeEntry();
      fireEvent.change(screen.getByLabelText('Sign-in code'), {
        target: { value: 'stale-code' },
      });
      fireEvent.click(
        screen.getByRole('button', { name: 'Continue with code' }),
      );
      expect(await screen.findByText('Code expired.')).toBeVisible();

      fireEvent.click(screen.getByRole('button', { name: 'Back' }));

      expect(screen.queryByText('Code expired.')).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Sign in with Genfeed' }),
      ).toBeEnabled();
    });

    it('offers the code form again after a used code never opened the app', async () => {
      vi.useFakeTimers();
      try {
        vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
        render(<LoginPage />);
        startDesktopSignIn();
        openCodeEntry();
        fireEvent.change(screen.getByLabelText('Sign-in code'), {
          target: { value: 'desktop-code' },
        });
        await act(async () => {
          fireEvent.click(
            screen.getByRole('button', { name: 'Continue with code' }),
          );
        });
        expect(
          screen.getByRole('heading', { name: 'Signing you in' }),
        ).toBeVisible();

        act(() => vi.advanceTimersByTime(60_000));
        startDesktopSignIn();

        expect(screen.getByLabelText('Sign-in code')).toBeEnabled();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
