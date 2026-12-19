'use client';

import { ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  type AuthTokenGetter,
  resolveAuthToken,
} from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthUser } from '@hooks/auth/use-auth-user/use-auth-user';
import { useThemeLogo } from '@hooks/ui/use-theme-logo/use-theme-logo';
import { EnvironmentService } from '@services/core/environment.service';
import { CopyButton } from '@ui/buttons/CopyButton';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import Spinner from '@ui/primitives/spinner';
import {
  AppWindow,
  CircleCheck,
  CircleX,
  Terminal,
  UserRound,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import OAuthConsentLayout, {
  OAuthClientCard,
  OAuthConsentColumn,
  OAuthConsentColumns,
} from '@/components/layouts/auth/OAuthConsentLayout';
import type {
  DesktopAuthCodeStatus,
  DesktopAuthorizeResponse,
  DesktopIdentity,
  FlowState,
} from '@/features/auth/props/oauth-cli-content.props';
import { redirectToCallback } from './callback-redirect';

const MIN_PORT = 1024;
const MAX_PORT = 65535;
const MOBILE_CALLBACK_TARGET = 'genfeed://auth';
const DESKTOP_CALLBACK_TARGET = 'genfeedai-desktop://auth';
const DESKTOP_CALLBACK_PROTOCOL = 'genfeedai-desktop:';
const DESKTOP_HANDOFF_SETTLE_MS = 1500;
// The shell usually redeems the code within a second or two, so ask quickly at
// first, then slow down to stay well inside the endpoint's rate limit.
const DESKTOP_STATUS_FAST_POLLS = 6;
const DESKTOP_STATUS_FAST_POLL_INTERVAL_MS = 500;
const DESKTOP_STATUS_POLL_INTERVAL_MS = 2000;
// Matches the server-side desktop auth code TTL; polling past it is pointless.
const DESKTOP_STATUS_POLL_TIMEOUT_MS = 5 * 60 * 1000;
const AUTH_CODE_PREVIEW_LENGTH = 8;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }

    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    function onAbort() {
      window.clearTimeout(timer);
      resolve();
    }

    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function parseDesktopCodeStatus(value: unknown): DesktopAuthCodeStatus | null {
  const status = (value as { status?: unknown } | null)?.status;

  return status === 'exchanged' || status === 'expired' || status === 'pending'
    ? status
    : null;
}

/**
 * Polls the API until the desktop app has exchanged the code, the code has
 * expired, or the TTL passes. Network hiccups keep polling; a 401 refreshes the
 * bearer token once per attempt.
 */
async function waitForDesktopExchange({
  getToken,
  initialToken,
  signal,
  state,
}: {
  getToken: AuthTokenGetter;
  initialToken: string;
  signal: AbortSignal;
  state: string;
}): Promise<DesktopAuthCodeStatus> {
  const deadline = Date.now() + DESKTOP_STATUS_POLL_TIMEOUT_MS;
  let token = initialToken;

  for (let poll = 0; !signal.aborted && Date.now() < deadline; poll += 1) {
    await sleep(
      poll < DESKTOP_STATUS_FAST_POLLS
        ? DESKTOP_STATUS_FAST_POLL_INTERVAL_MS
        : DESKTOP_STATUS_POLL_INTERVAL_MS,
      signal,
    );

    if (signal.aborted) {
      break;
    }

    try {
      const response = await fetch(
        `${EnvironmentService.apiEndpoint}/auth/desktop/status`,
        {
          body: JSON.stringify({ state }),
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          method: 'POST',
          signal,
        },
      );

      if (response.status === 401) {
        token = (await resolveAuthToken(getToken)) ?? token;
        continue;
      }

      if (!response.ok) {
        continue;
      }

      const status = parseDesktopCodeStatus(await response.json());

      if (status && status !== 'pending') {
        return status;
      }
    } catch {
      // Transient network failure: keep polling until the deadline.
    }
  }

  return 'pending';
}

function previewAuthCode(value: string): string {
  if (value.length <= AUTH_CODE_PREVIEW_LENGTH) {
    return value;
  }

  return `${value.slice(0, AUTH_CODE_PREVIEW_LENGTH)}…`;
}

function validatePort(value: string | null): number | null {
  if (!value) {
    return null;
  }

  const port = Number(value);

  if (!Number.isInteger(port) || port < MIN_PORT || port > MAX_PORT) {
    return null;
  }

  return port;
}

function parseErrorMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw);

    if (
      parsed?.errors &&
      Array.isArray(parsed.errors) &&
      parsed.errors.length > 0
    ) {
      const first = parsed.errors[0];
      return (
        first.message || first.longMessage || first.code || 'Request failed'
      );
    }

    if (parsed?.error) {
      return typeof parsed.error === 'string'
        ? parsed.error
        : parsed.error.message || 'Request failed';
    }

    if (parsed?.message) {
      return parsed.message;
    }
  } catch {
    // Not JSON — return as-is but trim it
  }

  const trimmed = raw.trim();
  return trimmed.length > 200 ? `${trimmed.slice(0, 200)}…` : trimmed;
}

function formatServerError(status: number, body: string): string {
  const message = parseErrorMessage(body);

  switch (status) {
    case 401:
      return 'Unauthorized. Please sign in again.';
    case 403:
      return 'Access denied. You may not have permission to generate CLI keys.';
    case 429:
      return 'Too many requests. Please wait a moment and try again.';
    case 500:
    case 502:
    case 503:
      return 'Server error. Please try again in a moment.';
    default:
      return message || `Request failed (${status})`;
  }
}

function getDesktopCallbackUrl(
  code: string,
  user: DesktopIdentity | null,
  callbackTarget: string | null,
  state: string | null,
): string {
  const target = callbackTarget || DESKTOP_CALLBACK_TARGET;
  const url = new URL(target);
  url.searchParams.set('code', code);
  if (state) {
    url.searchParams.set('state', state);
  }

  if (target === MOBILE_CALLBACK_TARGET) return url.toString();
  const email = user?.primaryEmailAddress?.emailAddress;
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ');

  if (user?.id) {
    url.searchParams.set('userId', user.id);
  }
  if (email) {
    url.searchParams.set('email', email);
  }
  if (name) {
    url.searchParams.set('name', name);
  }

  return url.toString();
}

function isDesktopCallbackTargetValid(value: string | null): boolean {
  if (value === MOBILE_CALLBACK_TARGET) return true;
  if (!value) {
    return true;
  }

  try {
    const url = new URL(value);
    return (
      url.protocol === DESKTOP_CALLBACK_PROTOCOL && url.hostname === 'auth'
    );
  } catch {
    return false;
  }
}

function CliAuthPageContent() {
  const searchParams = useSearchParams();
  const translate = useTranslations('common.oauth.cli');
  const { isSignedIn, isLoaded, getToken } = useAuthIdentity();
  const { user } = useAuthUser();
  const logoUrl = useThemeLogo();
  const [flowState, setFlowState] = useState<FlowState>({
    error: null,
    step: 'validating',
  });
  const [copyError, setCopyError] = useState<string | null>(null);
  const tokenRequestedRef = useRef(false);
  const flowControllerRef = useRef<AbortController | null>(null);

  const portParam = searchParams.get('port');
  const isDesktopMode = searchParams.get('desktop') === '1';
  const desktopReturnTo = searchParams.get('return_to');
  const desktopState = searchParams.get('state');
  const codeChallenge = searchParams.get('code_challenge');
  const codeChallengeMethod = searchParams.get('code_challenge_method');
  const authIntent =
    searchParams.get('intent') === 'signup' ? 'signup' : 'login';
  const hasValidDesktopReturnTarget =
    isDesktopCallbackTargetValid(desktopReturnTo);
  const port = validatePort(portParam);
  const callbackPath = `${APP_ROUTES.OAUTH_CLI}${searchParams.toString() ? `?${searchParams.toString()}` : ''}`;
  const authHref = `/${authIntent === 'signup' ? 'sign-up' : 'login'}?callbackUrl=${encodeURIComponent(callbackPath)}`;
  const callbackHost = isDesktopMode
    ? desktopReturnTo === MOBILE_CALLBACK_TARGET
      ? MOBILE_CALLBACK_TARGET
      : DESKTOP_CALLBACK_TARGET
    : `127.0.0.1:${port ?? ''}`;
  const flowScope = JSON.stringify([
    isDesktopMode,
    portParam,
    desktopReturnTo,
    desktopState,
    codeChallenge,
    codeChallengeMethod,
    user?.id,
  ]);

  // use-effect-audit: ignore cancels the sign-in handoff when the account, request or sign-in state changes
  useEffect(() => {
    void flowScope;
    void isSignedIn;
    // Session/profile refreshes must not cancel a handoff already in progress.
    // A different account/request, sign-out, or unmount must cancel it.
    flowControllerRef.current?.abort();
    tokenRequestedRef.current = false;

    return () => {
      flowControllerRef.current?.abort();
      tokenRequestedRef.current = false;
    };
  }, [flowScope, isSignedIn]);

  const requestTokenAndRedirect = useCallback(
    async (signal: AbortSignal) => {
      setFlowState({ error: null, step: 'requesting-token' });

      try {
        // Use the standard session JWT accepted by the API auth strategy.
        const token = await resolveAuthToken(getToken);

        if (signal.aborted) {
          return;
        }

        if (!token) {
          setFlowState({
            error: 'Failed to retrieve authentication token. Please try again.',
            step: 'error',
          });
          return;
        }

        // --- Desktop mode: call /auth/desktop/authorize with PKCE params ---
        if (isDesktopMode) {
          if (!codeChallenge || !codeChallengeMethod || !desktopState) {
            setFlowState({
              error:
                'Missing PKCE parameters. Restart sign-in from the Genfeed Desktop app.',
              step: 'error',
            });
            return;
          }

          const response = await fetch(
            `${EnvironmentService.apiEndpoint}/auth/desktop/authorize`,
            {
              body: JSON.stringify({
                codeChallenge,
                codeChallengeMethod,
                returnTo: desktopReturnTo ?? undefined,
                state: desktopState,
              }),
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
              },
              method: 'POST',
              signal,
            },
          );

          if (signal.aborted) {
            return;
          }

          if (!response.ok) {
            const errorBody = await response
              .text()
              .catch(() => 'Unknown error');
            setFlowState({
              error: formatServerError(response.status, errorBody),
              step: 'error',
            });
            return;
          }

          const data = (await response.json()) as DesktopAuthorizeResponse;

          if (signal.aborted) {
            return;
          }

          if (!data.code) {
            setFlowState({
              error:
                'Server did not return an authorization code. Please try again.',
              step: 'error',
            });
            return;
          }

          setFlowState({ apiKey: data.code, error: null, step: 'redirecting' });

          const callbackUrl = getDesktopCallbackUrl(
            data.code,
            user ?? null,
            desktopReturnTo,
            desktopState,
          );

          try {
            redirectToCallback(callbackUrl);
          } catch (error) {
            setFlowState({
              apiKey: data.code,
              error:
                error instanceof Error
                  ? error.message
                  : 'Failed to open the desktop app. Try again or copy the code below.',
              step: 'error',
            });
            return;
          }

          // The browser cannot observe whether the custom-scheme launch reached
          // the desktop app, so after a short settle window the page stops
          // claiming anything and shows the manual code path while it keeps
          // asking the API whether the app has exchanged the code.
          const settleTimer = window.setTimeout(() => {
            if (signal.aborted) {
              return;
            }

            setFlowState((current) =>
              current.step === 'redirecting'
                ? { apiKey: data.code, error: null, step: 'awaiting-desktop' }
                : current,
            );
          }, DESKTOP_HANDOFF_SETTLE_MS);

          const status = await waitForDesktopExchange({
            getToken,
            initialToken: token,
            signal,
            state: desktopState,
          });
          window.clearTimeout(settleTimer);

          if (signal.aborted) {
            return;
          }

          if (status === 'exchanged') {
            setFlowState({ error: null, step: 'success' });
            return;
          }

          if (status === 'expired') {
            setFlowState({
              apiKey: data.code,
              error:
                'The sign-in code expired before the desktop app used it. Try again to get a new code.',
              step: 'error',
            });
          }

          return;
        }

        // --- CLI PKCE mode: code_challenge present, no desktop=1 ---
        if (!codeChallenge || !codeChallengeMethod || !desktopState) {
          setFlowState({
            error:
              'This CLI version is no longer supported. Update it (`bun add -g @genfeedai/cli`) and run `gf login` again.',
            step: 'error',
          });
          return;
        }

        const response = await fetch(
          `${EnvironmentService.apiEndpoint}/auth/desktop/authorize`,
          {
            body: JSON.stringify({
              codeChallenge,
              codeChallengeMethod,
              state: desktopState,
            }),
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            method: 'POST',
            signal,
          },
        );

        if (signal.aborted) {
          return;
        }

        if (!response.ok) {
          const errorBody = await response.text().catch(() => 'Unknown error');
          setFlowState({
            error: formatServerError(response.status, errorBody),
            step: 'error',
          });
          return;
        }

        const data = (await response.json()) as DesktopAuthorizeResponse;

        if (!data.code) {
          setFlowState({
            error:
              'Server did not return an authorization code. Please try again.',
            step: 'error',
          });
          return;
        }

        setFlowState({ apiKey: data.code, error: null, step: 'redirecting' });

        const callbackUrl = `http://127.0.0.1:${port ?? 0}/callback?code=${encodeURIComponent(data.code)}&state=${encodeURIComponent(desktopState)}`;

        redirectToCallback(callbackUrl);

        setTimeout(() => {
          if (!signal.aborted) {
            setFlowState({ apiKey: data.code, error: null, step: 'success' });
          }
        }, 2000);
      } catch (err: unknown) {
        if (signal.aborted) {
          return;
        }

        const message =
          err instanceof Error ? err.message : 'An unexpected error occurred';
        setFlowState({ error: message, step: 'error' });
      }
    },
    [
      codeChallenge,
      codeChallengeMethod,
      desktopReturnTo,
      desktopState,
      getToken,
      isDesktopMode,
      port,
      user,
    ],
  );
  // use-effect-audit: ignore starts the sign-in handoff once the session loads, through a controller aborted on cleanup
  useEffect(() => {
    if (!isLoaded) {
      return;
    }

    if (isDesktopMode && !hasValidDesktopReturnTarget) {
      setFlowState({
        error:
          'Invalid desktop callback target. Restart sign-in from the Genfeed Desktop app.',
        step: 'error',
      });
      return;
    }

    if (!isDesktopMode && port === null) {
      setFlowState({
        error: portParam
          ? `Invalid port "${portParam}". Port must be a number between ${MIN_PORT} and ${MAX_PORT}.`
          : 'Missing port parameter. The CLI should open this page with a ?port= query parameter.',
        step: 'error',
      });
      return;
    }

    if (!isSignedIn) {
      setFlowState({ error: null, step: 'signing-in' });
      return;
    }

    if (!tokenRequestedRef.current) {
      tokenRequestedRef.current = true;
      const controller = new AbortController();
      flowControllerRef.current = controller;
      requestTokenAndRedirect(controller.signal);
    }
  }, [
    hasValidDesktopReturnTarget,
    isDesktopMode,
    isLoaded,
    isSignedIn,
    port,
    portParam,
    requestTokenAndRedirect,
  ]);

  const handleRetry = () => {
    setCopyError(null);
    // Stop any status polling from the previous attempt before starting over.
    flowControllerRef.current?.abort();
    tokenRequestedRef.current = false;
    setFlowState({ error: null, step: 'validating' });

    if (isDesktopMode || port !== null) {
      const controller = new AbortController();
      flowControllerRef.current = controller;
      tokenRequestedRef.current = true;
      requestTokenAndRedirect(controller.signal);
    }
  };

  if (isDesktopMode && desktopReturnTo === MOBILE_CALLBACK_TARGET) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        {flowState.step === 'success' ? (
          translate('success.title')
        ) : flowState.step === 'error' ? (
          <div role="alert">
            {translate('error.title')}
            <Button withWrapper={false} onClick={handleRetry}>
              {translate('actions.tryAgain')}
            </Button>
          </div>
        ) : flowState.step === 'signing-in' ? (
          <Link href={authHref}>{translate('signIn.action.login')}</Link>
        ) : flowState.apiKey ? (
          <Button
            withWrapper={false}
            onClick={() => {
              if (flowState.apiKey)
                redirectToCallback(
                  getDesktopCallbackUrl(
                    flowState.apiKey,
                    null,
                    MOBILE_CALLBACK_TARGET,
                    desktopState,
                  ),
                );
            }}
          >
            {translate('actions.openMobile')}
          </Button>
        ) : (
          <Spinner size={ComponentSize.SM} />
        )}
      </div>
    );
  }
  return (
    <OAuthConsentLayout
      isWide
      description={translate(
        isDesktopMode ? 'subtitle.desktop' : 'subtitle.cli',
      )}
      footer={
        flowState.step === 'success' ? undefined : (
          <>
            {translate(isDesktopMode ? 'footer.desktop' : 'footer.cli')}
            {!isDesktopMode && (
              <>
                <br />
                {translate('footer.noExternal')}
              </>
            )}
          </>
        )
      }
      title={translate(isDesktopMode ? 'title.desktop' : 'title.cli')}
    >
      <OAuthConsentColumns>
        <OAuthConsentColumn>
          <OAuthClientCard
            detail={translate('client.returnsTo', { host: callbackHost })}
            icon={
              isDesktopMode ? (
                <AppWindow className="size-4 text-muted-foreground" />
              ) : (
                <Terminal className="size-4 text-muted-foreground" />
              )
            }
            label={translate('client.label')}
            logoSrc={logoUrl}
            name={translate(isDesktopMode ? 'client.desktop' : 'client.cli')}
          />
          {user?.primaryEmailAddress?.emailAddress && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <UserRound aria-hidden="true" className="size-4 shrink-0" />
              {translate('requesting.signedInAs', {
                email: user.primaryEmailAddress.emailAddress,
              })}
            </p>
          )}
        </OAuthConsentColumn>

        <OAuthConsentColumn>
          {(!isLoaded || flowState.step === 'validating') && (
            <StepDisplay
              icon={<Spinner size={ComponentSize.SM} />}
              title={translate('initializing.title')}
              description={translate('initializing.description')}
            />
          )}

          {isLoaded && flowState.step === 'signing-in' && (
            <>
              <StepDisplay
                title={translate(`signIn.title.${authIntent}`)}
                description={translate(`signIn.description.${authIntent}`)}
              />
              <Button asChild className="w-full" withWrapper={false}>
                <Link href={authHref}>
                  {translate(`signIn.action.${authIntent}`)}
                </Link>
              </Button>
            </>
          )}

          {flowState.step === 'requesting-token' && (
            <StepDisplay
              icon={<Spinner size={ComponentSize.SM} />}
              title={translate('requesting.title')}
              description={translate(
                isDesktopMode
                  ? 'requesting.description.desktop'
                  : 'requesting.description.cli',
              )}
            />
          )}

          {flowState.step === 'redirecting' && (
            <>
              <StepDisplay
                icon={<Spinner size={ComponentSize.SM} />}
                title={translate(
                  isDesktopMode
                    ? 'redirecting.title.desktop'
                    : 'redirecting.title.cli',
                )}
                description={translate(
                  isDesktopMode
                    ? 'redirecting.description.desktop'
                    : 'redirecting.description.cli',
                )}
              />
              {!isDesktopMode && flowState.apiKey && (
                <CopyKeyFallback
                  apiKey={flowState.apiKey}
                  copyError={copyError}
                  isDesktopMode={isDesktopMode}
                  onCopyError={setCopyError}
                />
              )}
            </>
          )}

          {flowState.step === 'awaiting-desktop' && (
            <>
              <StepDisplay
                title={translate('awaiting.title')}
                description={translate('awaiting.description')}
              />
              {flowState.apiKey && (
                <CopyKeyFallback
                  apiKey={flowState.apiKey}
                  copyError={copyError}
                  isDesktopMode={isDesktopMode}
                  onCopyError={setCopyError}
                />
              )}
              <Button
                className="w-full"
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
                onClick={handleRetry}
              >
                {translate('actions.tryAgain')}
              </Button>
            </>
          )}

          {flowState.step === 'success' && (
            <>
              <StepDisplay
                icon={<CircleCheck className="size-4 text-success" />}
                title={translate(
                  isDesktopMode ? 'success.desktopTitle' : 'success.title',
                )}
                description={translate(
                  isDesktopMode
                    ? 'success.description.desktop'
                    : 'success.description.cli',
                )}
              />
              {!isDesktopMode && flowState.apiKey && (
                <CopyKeyFallback
                  apiKey={flowState.apiKey}
                  copyError={copyError}
                  isDesktopMode={isDesktopMode}
                  onCopyError={setCopyError}
                />
              )}
            </>
          )}

          {flowState.step === 'error' && (
            <>
              <StepDisplay
                icon={<CircleX className="size-4 text-destructive" />}
                title={translate('error.title')}
                description={flowState.error || translate('error.unknown')}
              />
              {flowState.apiKey && (
                <CopyKeyFallback
                  apiKey={flowState.apiKey}
                  copyError={copyError}
                  isDesktopMode={isDesktopMode}
                  onCopyError={setCopyError}
                />
              )}
              {(isDesktopMode || port !== null) && (
                <Button
                  className="w-full"
                  withWrapper={false}
                  onClick={handleRetry}
                >
                  {translate('actions.tryAgain')}
                </Button>
              )}
            </>
          )}
        </OAuthConsentColumn>
      </OAuthConsentColumns>
    </OAuthConsentLayout>
  );
}

function CopyKeyFallback({
  apiKey,
  copyError,
  isDesktopMode,
  onCopyError,
}: {
  apiKey: string;
  copyError: string | null;
  isDesktopMode: boolean;
  onCopyError: (message: string | null) => void;
}) {
  const translate = useTranslations('common.oauth.cli');

  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">
        {translate(
          isDesktopMode ? 'fallback.hint.desktop' : 'fallback.hint.cli',
        )}
      </p>
      <div className="flex items-center gap-2">
        <Input
          aria-label={translate('fallback.codeLabel')}
          className="flex-1 font-mono"
          isReadOnly
          value={copyError ? apiKey : previewAuthCode(apiKey)}
          onChange={() => undefined}
        />
        <CopyButton
          copiedLabel={translate('actions.copied')}
          isSilent
          label={translate('actions.copy')}
          onCopied={() => onCopyError(null)}
          onCopyFailed={() =>
            onCopyError(
              'Clipboard access was denied. Select the full code below and copy it manually.',
            )
          }
          showLabel
          value={apiKey}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        />
      </div>
      {copyError && <InlineMessage tone="error">{copyError}</InlineMessage>}
    </div>
  );
}

/** One step of the hand-off: a short status line and what to do next. */
function StepDisplay({
  icon,
  title,
  description,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="space-y-1.5">
      <h2 className="flex items-center gap-2 text-sm font-medium">
        {icon}
        {title}
      </h2>
      <p className="text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

export default function CliAuthPage() {
  return (
    <Suspense fallback={null}>
      <CliAuthPageContent />
    </Suspense>
  );
}
