'use client';

import { dropUnclaimedSignedOutMessage } from '@genfeedai/agent/stores/signed-out-message.store';
import { getSession, signIn } from '@genfeedai/auth-client';
import { resolveAuthContinuation } from '@genfeedai/auth-client/callback';
import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IDesktopSignInProgress } from '@genfeedai/contracts/desktop';
import { GoogleColorIcon } from '@genfeedai/helpers/ui/icons/brands';
import CardIcon from '@ui/card/icon/CardIcon';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import Spinner from '@ui/primitives/spinner';
import { KeyRound, Mail, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  type ChangeEvent,
  type FormEvent,
  type MouseEvent,
  useEffect,
  useEffectEvent,
  useReducer,
  useRef,
  useState,
} from 'react';
import AuthActionSurface from '@/components/layouts/auth/AuthActionSurface';
import AuthFormLayout from '@/components/layouts/auth/AuthFormLayout';
import type {
  InvitationNotice,
  LoginBetterAuthProps,
} from '@/features/auth/props/login-better-auth.props';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import { getDesktopBridge } from '@/lib/desktop/runtime';

import {
  getAuthCallbackURL,
  getAuthErrorCallbackURL,
  getAuthFlowHref,
  resolveOAuthLoginErrorMessage,
  toAbsoluteAuthCallbackURL,
} from '../auth-callback-url';
import AuthShowcaseAside from '../auth-showcase-aside';
import {
  AUTH_LINK_CLASS_NAME,
  AUTH_PRIMARY_BUTTON_CLASS_NAME,
  AUTH_SECONDARY_BUTTON_CLASS_NAME,
  AuthBackLink,
  AuthFooterPrompt,
  AuthFormActions,
} from '../auth-ui';
import { useIsGoogleSignInAvailable } from '../use-is-google-sign-in-available';
import { useIsMagicLinkAvailable } from '../use-is-magic-link-available';
import { SUBMIT_REDIRECTING, useSingleSubmit } from '../use-single-submit';
import { useTurnstileToken } from '../use-turnstile-token';
import {
  createLoginFlowState,
  getLoginErrorMessage,
  isLoginSubmitting,
  loginFlowReducer,
} from './login-flow-state';

const LOGIN_TITLE = 'Welcome back';
const LOGIN_DESCRIPTION = 'Sign in to Genfeed';
const DESKTOP_BRIDGE_UNAVAILABLE_MESSAGE =
  'Desktop sign-in is unavailable because the desktop bridge could not be loaded.';
/** Past the shell's own exchange and load limits, so it never cuts one short. */
const DESKTOP_SIGN_IN_TIMEOUT_MS = 60_000;
const DESKTOP_IPC_ERROR_PREFIX =
  /Error invoking remote method '[^']+':(?: Error:)?\s*/;

function readDesktopBridgeError(error: unknown, fallback: string): string {
  if (!(error instanceof Error) || !error.message.trim()) {
    return fallback;
  }

  const message = error.message.replace(DESKTOP_IPC_ERROR_PREFIX, '').trim();
  return message || fallback;
}

function getInvitationNotice(
  outcome: string | null,
): InvitationNotice | undefined {
  switch (outcome) {
    case 'accepted':
      return {
        message:
          'Invitation accepted. Sign in to continue to your organization.',
        variant: 'success',
      };
    case 'already-accepted':
      return {
        message:
          'This invitation was already accepted. Sign in, or ask an organization admin to resend it.',
        variant: 'info',
      };
    case 'expired':
      return {
        message:
          'This invitation has expired. Ask an organization admin to resend it.',
        variant: 'warning',
      };
    case 'revoked':
      return {
        message:
          'This invitation was revoked. Ask an organization admin for a new invitation.',
        variant: 'warning',
      };
    case 'invalid':
      return {
        message:
          'This invitation link is invalid or no longer available. Ask an organization admin for a new invitation.',
        variant: 'destructive',
      };
    default:
      return undefined;
  }
}

export type { LoginBetterAuthProps };

export default function LoginBetterAuth({
  callbackURL: requestedCallbackURL,
  description = LOGIN_DESCRIPTION,
  isActionsDisabled = false,
  mode = 'chooser',
  notice,
  title = LOGIN_TITLE,
}: LoginBetterAuthProps) {
  const translate = useTranslations('common');
  const searchParams = useSearchParams();
  const isDesktop = useIsDesktopClient();
  const isGoogleSignInAvailable = useIsGoogleSignInAvailable();
  const isMagicLinkAvailable = useIsMagicLinkAvailable();
  const { getCaptchaFetchOptions } = useTurnstileToken();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // The single-submit guards drop a double submit before React re-renders;
  // the flow reducer owns what the page shows.
  const { runSubmit: runMagicLinkSubmit } = useSingleSubmit();
  const { runSubmit: runPasswordSubmit } = useSingleSubmit();
  const [flow, dispatchFlow] = useReducer(
    loginFlowReducer,
    searchParams.get('error'),
    (error: string | null) =>
      createLoginFlowState(resolveOAuthLoginErrorMessage(error)),
  );
  const [isDesktopBridgeAvailable, setIsDesktopBridgeAvailable] =
    useState(false);
  const [desktopAuthCode, setDesktopAuthCode] = useState('');
  const [isCodeEntryOpen, setIsCodeEntryOpen] = useState(false);
  const isSubmitting = isLoginSubmitting(flow, 'magic_link');
  const isPasswordSubmitting = isLoginSubmitting(flow, 'password');
  const isSocialSubmitting = isLoginSubmitting(flow, 'social');
  const isDesktopSigningIn = isLoginSubmitting(flow, 'desktop');
  const isWaitingForBrowser = flow.status === 'waiting_desktop_session';
  const errorMessage = getLoginErrorMessage(flow, 'magic_link');
  const passwordErrorMessage = getLoginErrorMessage(flow, 'password');
  const socialErrorMessage = getLoginErrorMessage(flow, 'social');
  const desktopErrorMessage = getLoginErrorMessage(flow, 'desktop');
  const callbackURL =
    resolveAuthContinuation(requestedCallbackURL ?? null) ??
    getAuthCallbackURL(searchParams);
  const authCallbackURL = toAbsoluteAuthCallbackURL(callbackURL);
  const chooserHref = getAuthFlowHref(APP_ROUTES.LOGIN, callbackURL);
  const magicLinkHref = getAuthFlowHref(
    APP_ROUTES.LOGIN_MAGIC_LINK,
    callbackURL,
  );
  const passwordHref = getAuthFlowHref(APP_ROUTES.LOGIN_PASSWORD, callbackURL);
  const forgotPasswordHref = getAuthFlowHref(
    APP_ROUTES.FORGOT_PASSWORD,
    callbackURL,
  );
  const signUpHref = getAuthFlowHref(APP_ROUTES.SIGN_UP, callbackURL);
  const invitationNotice = getInvitationNotice(searchParams.get('invitation'));
  // A locked link stays where it is: out of the tab order, inert to a click.
  const lockedLinkProps = isActionsDisabled
    ? {
        'aria-disabled': true,
        className: 'pointer-events-none opacity-50',
        onClick: (event: MouseEvent<HTMLAnchorElement>) =>
          event.preventDefault(),
        tabIndex: -1,
      }
    : {};

  const stalledSignInTimer = useRef<number | undefined>(undefined);

  // Bounds how long the shell may take to open the app. A new attempt replaces
  // the limit, and the reducer ignores one whose attempt already ended.
  function limitDesktopSignIn() {
    window.clearTimeout(stalledSignInTimer.current);
    stalledSignInTimer.current = window.setTimeout(() => {
      dispatchFlow({
        message: translate('loginForm.signInStalled'),
        type: 'desktop_sign_in_stalled',
      });
    }, DESKTOP_SIGN_IN_TIMEOUT_MS);
  }

  const startGoogle = useEffectEvent(() => handleSocialSignIn('google'));
  // A shell without sign-in progress only says that its session changed, so ask
  // whether that left this window signed in. The shell opens the app itself.
  const confirmDesktopSession = useEffectEvent(async () => {
    if (!isWaitingForBrowser) {
      return;
    }

    const result = await getSession().catch(() => null);
    if (result?.data?.session) {
      dispatchFlow({ type: 'desktop_session_ready' });
      limitDesktopSignIn();
    }
  });
  const showSignInProgress = useEffectEvent(
    (progress: IDesktopSignInProgress) => {
      if (progress.status === 'failed') {
        dispatchFlow({
          message: progress.message,
          method: 'desktop',
          type: 'fail',
        });
        return;
      }

      dispatchFlow({ method: 'desktop', type: 'submit' });
      limitDesktopSignIn();
    },
  );
  const startedMobileLogin = useRef(false);
  const mobileGoogle =
    searchParams.get('provider') === 'google' &&
    callbackURL.startsWith(`${APP_ROUTES.OAUTH_CLI}?`) &&
    new URLSearchParams(callbackURL.split('?')[1]).get('return_to') ===
      'genfeed://auth';

  // use-effect-audit: ignore synchronize the native sign-in handoff and unsubscribe from desktop session changes
  useEffect(() => {
    dropUnclaimedSignedOutMessage(callbackURL);
    if (!isDesktop) {
      dropUnclaimedSignedOutMessage(callbackURL);
      if (
        mobileGoogle &&
        !isActionsDisabled &&
        isGoogleSignInAvailable &&
        !startedMobileLogin.current
      ) {
        startedMobileLogin.current = true;
        void startGoogle();
      }
      return;
    }

    const bridge = getDesktopBridge();

    if (!bridge) {
      dispatchFlow({
        message: DESKTOP_BRIDGE_UNAVAILABLE_MESSAGE,
        method: 'desktop',
        type: 'fail',
      });
      setIsDesktopBridgeAvailable(false);
      return;
    }

    dispatchFlow({ type: 'desktop_bridge_ready' });
    setIsDesktopBridgeAvailable(true);

    const unsubscribeSession = bridge.auth.onDidChangeSession(() => {
      void confirmDesktopSession();
    });
    const unsubscribeProgress = bridge.auth.onDidChangeSignInProgress?.(
      (progress) => showSignInProgress(progress),
    );

    return () => {
      unsubscribeSession();
      unsubscribeProgress?.();
    };
  }, [
    callbackURL,
    isDesktop,
    mobileGoogle,
    isActionsDisabled,
    isGoogleSignInAvailable,
  ]);

  async function handleDesktopLogin() {
    const bridge = getDesktopBridge();

    if (!bridge) {
      dispatchFlow({
        message: DESKTOP_BRIDGE_UNAVAILABLE_MESSAGE,
        method: 'desktop',
        type: 'fail',
      });
      setIsDesktopBridgeAvailable(false);
      return;
    }

    dispatchFlow({ type: 'wait_for_desktop_session' });

    try {
      // Sign-in runs in the system browser (password managers work there);
      // the shell reopens this continuation once the callback lands.
      await bridge.auth.login(callbackURL === '/' ? undefined : callbackURL);
    } catch {
      dispatchFlow({
        message: 'The system browser could not be opened. Please try again.',
        method: 'desktop',
        type: 'fail',
      });
    }
  }

  function handleDesktopBack() {
    dispatchFlow({ type: 'reset' });
    setDesktopAuthCode('');
    setIsCodeEntryOpen(false);
  }

  async function handleDesktopCompleteWithCode(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    const bridge = getDesktopBridge();
    const code = desktopAuthCode.trim();

    if (!bridge) {
      dispatchFlow({
        errorMessage: DESKTOP_BRIDGE_UNAVAILABLE_MESSAGE,
        type: 'wait_for_desktop_session',
      });
      return;
    }

    if (!code) {
      dispatchFlow({
        errorMessage: 'Paste the sign-in code from the browser.',
        type: 'wait_for_desktop_session',
      });
      return;
    }

    dispatchFlow({ method: 'desktop', type: 'submit' });
    limitDesktopSignIn();

    try {
      await bridge.auth.completeWithCode(code);
    } catch (error) {
      dispatchFlow({
        errorMessage: readDesktopBridgeError(
          error,
          'The sign-in code could not be used. Copy it again from the browser.',
        ),
        type: 'wait_for_desktop_session',
      });
    }
  }

  function handleMagicLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return runMagicLinkSubmit(sendMagicLink);
  }

  async function sendMagicLink() {
    dispatchFlow({ method: 'magic_link', type: 'submit' });

    try {
      const result = await signIn.magicLink({
        callbackURL: toAbsoluteAuthCallbackURL(callbackURL),
        email,
        fetchOptions: await getCaptchaFetchOptions(),
      });
      if (result?.error) {
        dispatchFlow({
          message:
            result.error.message ??
            'Failed to send sign-in link. Please try again.',
          method: 'magic_link',
          type: 'fail',
        });
      } else {
        dispatchFlow({ type: 'link_sent' });
      }
    } catch {
      dispatchFlow({
        message: 'Failed to send sign-in link. Please try again.',
        method: 'magic_link',
        type: 'fail',
      });
    }
  }

  function handleEmailPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return runPasswordSubmit(signInWithPassword);
  }

  async function signInWithPassword() {
    dispatchFlow({ method: 'password', type: 'submit' });

    try {
      const result = await signIn.email({
        callbackURL: authCallbackURL,
        email,
        password,
      });
      if (result?.error) {
        dispatchFlow({
          message:
            result.error.message ??
            'Failed to sign in with email and password. Please try again.',
          method: 'password',
          type: 'fail',
        });
        return;
      }

      // Better Auth may not navigate when the session is already warm after an
      // API bounce. Always land on the requested post-auth destination.
      window.location.assign(authCallbackURL);
      // Keep the form locked until the navigation lands.
      return SUBMIT_REDIRECTING;
    } catch {
      dispatchFlow({
        message: 'Failed to sign in with email and password. Please try again.',
        method: 'password',
        type: 'fail',
      });
    }
  }

  async function handleSocialSignIn(provider: 'google') {
    dispatchFlow({ method: 'social', type: 'submit' });

    try {
      const result = await signIn.social({
        callbackURL: authCallbackURL,
        errorCallbackURL: getAuthErrorCallbackURL(callbackURL),
        provider,
      });
      if (result?.error) {
        dispatchFlow({
          message:
            result.error.message ??
            'Failed to continue with Google. Please try again.',
          method: 'social',
          type: 'fail',
        });
        return;
      }
      // Better Auth navigates to Google; until then the chooser is idle again.
      dispatchFlow({ type: 'reset' });
    } catch {
      dispatchFlow({
        message: 'Failed to continue with Google. Please try again.',
        method: 'social',
        type: 'fail',
      });
    }
  }

  if (isDesktop) {
    return (
      <AuthFormLayout
        description={
          isDesktopSigningIn
            ? translate('loginForm.signingInDescription')
            : translate('loginForm.desktopDescription')
        }
        logoSize="compact"
        title={
          isDesktopSigningIn
            ? translate('loginForm.signingIn')
            : translate('loginForm.connectTitle')
        }
      >
        <AuthActionSurface
          actions={
            isDesktopSigningIn ? null : isWaitingForBrowser ? (
              <>
                <Button
                  type="button"
                  variant={ButtonVariant.SECONDARY}
                  onClick={() => void handleDesktopLogin()}
                  className={AUTH_SECONDARY_BUTTON_CLASS_NAME}
                  withWrapper={false}
                >
                  {translate('loginForm.openBrowserAgain')}
                </Button>
                <Button
                  type="button"
                  variant={ButtonVariant.SECONDARY}
                  onClick={handleDesktopBack}
                  className={AUTH_SECONDARY_BUTTON_CLASS_NAME}
                  withWrapper={false}
                >
                  {translate('loginForm.back')}
                </Button>
                {isCodeEntryOpen ? (
                  <Form
                    onSubmit={(event) =>
                      void handleDesktopCompleteWithCode(event)
                    }
                  >
                    <Field label={translate('loginForm.signInCode')}>
                      <Input
                        autoComplete="off"
                        name="desktop-signin-code"
                        placeholder={translate(
                          'loginForm.signInCodePlaceholder',
                        )}
                        spellCheck={false}
                        value={desktopAuthCode}
                        onChange={(event: ChangeEvent<HTMLInputElement>) =>
                          setDesktopAuthCode(event.target.value)
                        }
                      />
                    </Field>
                    <Button
                      type="submit"
                      variant={ButtonVariant.DEFAULT}
                      isDisabled={desktopAuthCode.trim().length === 0}
                      className={AUTH_PRIMARY_BUTTON_CLASS_NAME}
                      withWrapper={false}
                    >
                      {translate('loginForm.continueWithCode')}
                    </Button>
                  </Form>
                ) : (
                  <Button
                    type="button"
                    variant={ButtonVariant.LINK}
                    onClick={() => setIsCodeEntryOpen(true)}
                    withWrapper={false}
                  >
                    {translate('loginForm.useCodeInstead')}
                  </Button>
                )}
              </>
            ) : (
              <Button
                type="button"
                variant={ButtonVariant.DEFAULT}
                onClick={() => void handleDesktopLogin()}
                isDisabled={!isDesktopBridgeAvailable}
                className={AUTH_PRIMARY_BUTTON_CLASS_NAME}
                withWrapper={false}
              >
                {translate('loginForm.signInWithGenfeed')}
              </Button>
            )
          }
          error={desktopErrorMessage}
          hideHeading
          supportingCopy={
            isDesktopSigningIn ? (
              <div className="flex justify-center">
                <Spinner ariaLabel={translate('loginForm.signingIn')} />
              </div>
            ) : isWaitingForBrowser ? (
              <div className="space-y-2">
                <p aria-live="polite">
                  {translate('loginForm.waitingForBrowser')}
                </p>
                <p>
                  {isCodeEntryOpen
                    ? translate('desktopAuth.pasteCodeHint')
                    : translate('loginForm.finishInBrowser')}
                </p>
              </div>
            ) : null
          }
        />
      </AuthFormLayout>
    );
  }

  if (mode === 'magic-link' && flow.status === 'link_sent') {
    return (
      <AuthFormLayout
        description={
          <>
            <p>
              {translate('loginForm.sentLinkTo')}{' '}
              <strong className="break-all font-medium text-foreground">
                {email}
              </strong>
            </p>
            <p>{translate('loginForm.clickEmailLink')}</p>
          </>
        }
        aside={<AuthShowcaseAside />}
        logoSize="compact"
        title={translate('loginForm.checkEmail')}
        headingIcon={
          <CardIcon
            tone="muted"
            size="xl"
            isBordered
            icon={
              <Mail aria-hidden="true" className="size-5 text-foreground" />
            }
          />
        }
      >
        <AuthBackLink
          href={chooserHref}
          label={translate('loginForm.backToSignIn')}
        />
      </AuthFormLayout>
    );
  }

  if (mode === 'magic-link') {
    return (
      <AuthFormLayout
        description={translate('loginForm.magicLinkDescription')}
        aside={<AuthShowcaseAside />}
        logoSize="compact"
        title={translate('loginForm.magicLinkTitle')}
      >
        <div className="w-full space-y-6">
          <Form onSubmit={handleMagicLink}>
            <Field label={translate('loginForm.email')} isRequired>
              <Input
                type="email"
                name="email"
                autoComplete="email"
                placeholder={translate('loginForm.emailPlaceholder')}
                value={email}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setEmail(e.target.value)
                }
                isRequired
                isDisabled={isSubmitting}
                hasError={!!errorMessage}
              />
            </Field>

            {errorMessage ? (
              <InlineMessage tone="error">{errorMessage}</InlineMessage>
            ) : null}

            <AuthFormActions backHref={chooserHref}>
              <Button
                type="submit"
                variant={ButtonVariant.DEFAULT}
                isLoading={isSubmitting}
                isDisabled={!email || isSubmitting}
                className={AUTH_PRIMARY_BUTTON_CLASS_NAME}
                withWrapper={false}
              >
                {translate('loginForm.sendLink')}
              </Button>
            </AuthFormActions>
          </Form>
        </div>
      </AuthFormLayout>
    );
  }

  if (mode === 'password') {
    return (
      <AuthFormLayout
        description={translate('loginForm.passwordDescription')}
        aside={<AuthShowcaseAside />}
        logoSize="compact"
        title={translate('loginForm.passwordTitle')}
      >
        <div className="w-full space-y-6">
          <Form onSubmit={handleEmailPassword}>
            <Field label={translate('loginForm.email')} isRequired>
              <Input
                type="email"
                name="email"
                autoComplete="username"
                placeholder={translate('loginForm.emailPlaceholder')}
                value={email}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setEmail(e.target.value)
                }
                isRequired
                isDisabled={isPasswordSubmitting}
                hasError={!!passwordErrorMessage}
              />
            </Field>

            <Field label={translate('loginForm.password')} isRequired>
              <Input
                type="password"
                name="password"
                autoComplete="current-password"
                placeholder={translate('loginForm.passwordPlaceholder')}
                value={password}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setPassword(e.target.value)
                }
                isRequired
                isDisabled={isPasswordSubmitting}
                hasError={!!passwordErrorMessage}
              />
            </Field>

            <div className="text-right">
              <Link
                href={forgotPasswordHref}
                className={`text-sm ${AUTH_LINK_CLASS_NAME}`}
              >
                {translate('loginForm.forgotPassword')}
              </Link>
            </div>

            {passwordErrorMessage ? (
              <InlineMessage tone="error">{passwordErrorMessage}</InlineMessage>
            ) : null}

            <AuthFormActions backHref={chooserHref}>
              <Button
                type="submit"
                variant={ButtonVariant.DEFAULT}
                isLoading={isPasswordSubmitting}
                isDisabled={!email || !password || isPasswordSubmitting}
                className={AUTH_PRIMARY_BUTTON_CLASS_NAME}
                withWrapper={false}
              >
                {translate('loginForm.signIn')}
              </Button>
            </AuthFormActions>
          </Form>
        </div>
      </AuthFormLayout>
    );
  }

  return (
    <AuthFormLayout
      description={description}
      aside={<AuthShowcaseAside />}
      logoSize="compact"
      title={title}
    >
      <div className="w-full space-y-4">
        {invitationNotice ? (
          <Alert variant={invitationNotice.variant}>
            {invitationNotice.message}
          </Alert>
        ) : null}
        {notice}
        <AuthActionSurface
          actions={
            <>
              {isGoogleSignInAvailable ? (
                <Button
                  type="button"
                  variant={ButtonVariant.SECONDARY}
                  onClick={() => handleSocialSignIn('google')}
                  icon={
                    <GoogleColorIcon className="size-4" aria-hidden="true" />
                  }
                  isLoading={isSocialSubmitting}
                  isDisabled={isActionsDisabled}
                  className={AUTH_SECONDARY_BUTTON_CLASS_NAME}
                  withWrapper={false}
                >
                  {translate('loginForm.google')}
                </Button>
              ) : null}

              {isMagicLinkAvailable ? (
                <Button
                  asChild
                  variant={ButtonVariant.SECONDARY}
                  className={AUTH_SECONDARY_BUTTON_CLASS_NAME}
                  withWrapper={false}
                >
                  <Link href={magicLinkHref} {...lockedLinkProps}>
                    <Sparkles className="size-4" aria-hidden="true" />
                    <span>{translate('loginForm.magicLink')}</span>
                  </Link>
                </Button>
              ) : null}

              <Button
                asChild
                variant={ButtonVariant.SECONDARY}
                className={AUTH_SECONDARY_BUTTON_CLASS_NAME}
                withWrapper={false}
              >
                <Link href={passwordHref} {...lockedLinkProps}>
                  <KeyRound className="size-4" aria-hidden="true" />
                  <span>{translate('loginForm.emailPassword')}</span>
                </Link>
              </Button>
            </>
          }
          error={socialErrorMessage}
          footer={
            <AuthFooterPrompt>
              {translate('loginForm.noAccount')}{' '}
              <Link
                href={signUpHref}
                {...lockedLinkProps}
                className={
                  isActionsDisabled
                    ? `${AUTH_LINK_CLASS_NAME} ${lockedLinkProps.className}`
                    : AUTH_LINK_CLASS_NAME
                }
              >
                {translate('loginForm.signUp')}
              </Link>
            </AuthFooterPrompt>
          }
          hideHeading
        />
      </div>
    </AuthFormLayout>
  );
}
