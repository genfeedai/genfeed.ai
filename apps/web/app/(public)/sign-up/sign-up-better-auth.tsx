'use client';

import { dropUnclaimedSignedOutMessage } from '@genfeedai/agent/stores/signed-out-message.store';
import { signIn, signUp } from '@genfeedai/auth-client';
import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { ISignupAttribution } from '@genfeedai/contracts/interfaces';
import { GoogleColorIcon } from '@genfeedai/helpers/ui/icons/brands';
import { Button } from '@ui/primitives/button';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { KeyRound, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ChangeEvent, type FormEvent, useEffect, useState } from 'react';
import AuthFormLayout from '@/components/layouts/auth/AuthFormLayout';
import type { SignUpBetterAuthProps } from '@/features/auth/props/sign-up-better-auth.props';

import { ANALYTICS_EVENTS, captureAnalyticsEvent } from '@/lib/analytics';
import {
  hasPaidPlanIntent,
  persistOnboardingHandoffParams,
  persistSignupAttribution,
} from '@/lib/onboarding/onboarding-access.util';
import {
  getAuthCallbackURL,
  toAbsoluteAuthCallbackURL,
} from '../auth-callback-url';
import AuthShowcaseAside from '../auth-showcase-aside';
import {
  AUTH_LINK_CLASS_NAME,
  AUTH_PRIMARY_BUTTON_CLASS_NAME,
  AUTH_SECONDARY_BUTTON_CLASS_NAME,
  AuthCheckEmail,
  AuthFooterPrompt,
  AuthFormActions,
} from '../auth-ui';
import { useIsGoogleSignInAvailable } from '../use-is-google-sign-in-available';
import { useIsMagicLinkAvailable } from '../use-is-magic-link-available';
import { SUBMIT_REDIRECTING, useSingleSubmit } from '../use-single-submit';
import { useTurnstileToken } from '../use-turnstile-token';

const MIN_PASSWORD_LENGTH = 8;
const SIGN_UP_MAGIC_LINK_METADATA = { intent: 'signup' } as const;

function getSignUpModeHref(
  path: string,
  searchParams: Pick<URLSearchParams, 'toString'>,
) {
  const params = searchParams.toString();
  return params ? `${path}?${params}` : path;
}

function getLoginHref(callbackURL: string) {
  if (callbackURL === '/') {
    return APP_ROUTES.LOGIN;
  }

  const params = new URLSearchParams({ callbackUrl: callbackURL });
  return `${APP_ROUTES.LOGIN}?${params.toString()}`;
}

function getSignupFunnelIntentProperties(
  searchParams: Pick<URLSearchParams, 'get'>,
) {
  return {
    hasCloudHandoff: searchParams.get('accessMode') === 'cloud',
    hasCreditsIntent: Boolean(searchParams.get('credits')?.trim()),
    hasPlanIntent: hasPaidPlanIntent(searchParams.get('plan')),
  };
}

export default function SignUpBetterAuth({
  mode = 'chooser',
}: SignUpBetterAuthProps) {
  const translate = useTranslations('common');
  const searchParams = useSearchParams();
  const isGoogleSignInAvailable = useIsGoogleSignInAvailable();
  const isMagicLinkAvailable = useIsMagicLinkAvailable();
  const { getCaptchaFetchOptions } = useTurnstileToken();

  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const { isSubmitting, runSubmit } = useSingleSubmit();
  const [isSocialSubmitting, setIsSocialSubmitting] = useState(false);
  const [isEmailSent, setIsEmailSent] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [signupAttribution, setSignupAttribution] =
    useState<ISignupAttribution | null>(null);
  const [socialErrorMessage, setSocialErrorMessage] = useState<string | null>(
    null,
  );
  const callbackURL = getAuthCallbackURL(searchParams, {
    defaultCallbackURL: APP_ROUTES.ONBOARDING.POST_SIGNUP,
    includeOnboardingHandoffParams: true,
    signupAttribution,
  });
  const authCallbackURL = toAbsoluteAuthCallbackURL(callbackURL);
  const chooserHref = getSignUpModeHref(APP_ROUTES.SIGN_UP, searchParams);
  const magicLinkHref = getSignUpModeHref(
    APP_ROUTES.SIGN_UP_MAGIC_LINK,
    searchParams,
  );
  const passwordHref = getSignUpModeHref(
    APP_ROUTES.SIGN_UP_PASSWORD,
    searchParams,
  );
  const loginHref = getLoginHref(callbackURL);

  // use-effect-audit: ignore writes to browser storage
  useEffect(() => {
    dropUnclaimedSignedOutMessage(
      getAuthCallbackURL(new URLSearchParams(window.location.search)),
    );
    persistOnboardingHandoffParams(window.location.search);
    setSignupAttribution(
      persistSignupAttribution({
        hostname: window.location.hostname,
        referrer: document.referrer,
        search: window.location.search,
      }),
    );
  }, []);

  function handleMagicLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return runSubmit(sendMagicLink);
  }

  async function sendMagicLink() {
    setErrorMessage(null);
    setSocialErrorMessage(null);

    const normalizedEmail = email.trim().toLowerCase();
    setEmail(normalizedEmail);

    try {
      captureAnalyticsEvent(ANALYTICS_EVENTS.SIGNUP_STARTED, {
        ...getSignupFunnelIntentProperties(searchParams),
        method: 'magic_link',
      });
      const result = await signIn.magicLink({
        callbackURL: authCallbackURL,
        email: normalizedEmail,
        fetchOptions: await getCaptchaFetchOptions(),
        metadata: SIGN_UP_MAGIC_LINK_METADATA,
      });
      if (result?.error) {
        setErrorMessage(
          result.error.message ?? translate('signUpForm.sendLinkFailed'),
        );
      } else {
        setIsEmailSent(true);
      }
    } catch {
      setErrorMessage(translate('signUpForm.sendLinkFailed'));
    }
  }

  function handlePasswordSignUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return runSubmit(signUpWithPassword);
  }

  async function signUpWithPassword() {
    setErrorMessage(null);
    setSocialErrorMessage(null);

    const normalizedEmail = email.trim().toLowerCase();
    setEmail(normalizedEmail);

    try {
      captureAnalyticsEvent(ANALYTICS_EVENTS.SIGNUP_STARTED, {
        ...getSignupFunnelIntentProperties(searchParams),
        method: 'password',
      });
      const result = await signUp.email({
        callbackURL: authCallbackURL,
        email: normalizedEmail,
        fetchOptions: await getCaptchaFetchOptions(),
        name: name.trim(),
        password,
      });
      if (result?.error) {
        setErrorMessage(
          result.error.message ?? translate('signUpForm.createFailed'),
        );
        return;
      }

      // No session token means the deployment requires email verification
      // first; the verification email carries the user on from there.
      if (!result?.data?.token) {
        setIsEmailSent(true);
        return;
      }

      // Better Auth may not navigate once the account is created. Always land
      // on the requested post-signup destination.
      window.location.assign(authCallbackURL);
      // Keep the form locked until the navigation lands, so the account is
      // never submitted twice.
      return SUBMIT_REDIRECTING;
    } catch {
      setErrorMessage(translate('signUpForm.createFailed'));
    }
  }

  async function handleSocialSignUp(provider: 'google') {
    setSocialErrorMessage(null);
    setErrorMessage(null);
    setIsSocialSubmitting(true);
    try {
      captureAnalyticsEvent(ANALYTICS_EVENTS.SIGNUP_STARTED, {
        ...getSignupFunnelIntentProperties(searchParams),
        method: provider,
      });
      const result = await signIn.social({
        callbackURL: authCallbackURL,
        provider,
      });
      if (result?.error) {
        setSocialErrorMessage(
          result.error.message ?? translate('signUpForm.googleFailed'),
        );
      }
    } catch {
      setSocialErrorMessage(translate('signUpForm.googleFailed'));
    } finally {
      setIsSocialSubmitting(false);
    }
  }

  if (mode === 'password' && isEmailSent) {
    return (
      <AuthFormLayout
        description={
          <>
            {translate('signUpForm.verifyEmailSentTo')} <strong>{email}</strong>
            . {translate('signUpForm.verifyEmailClick')}
          </>
        }
        aside={<AuthShowcaseAside />}
        logoSize="compact"
        title={translate('loginForm.checkEmail')}
      >
        <AuthCheckEmail backHref={chooserHref} />
      </AuthFormLayout>
    );
  }

  if (mode === 'password') {
    return (
      <AuthFormLayout
        description={translate('signUpForm.passwordDescription')}
        aside={<AuthShowcaseAside />}
        logoSize="compact"
        title={translate('signUpForm.passwordTitle')}
      >
        <div className="w-full space-y-6">
          <Form onSubmit={handlePasswordSignUp}>
            <Field label={translate('signUpForm.name')} isRequired>
              <Input
                type="text"
                name="name"
                autoComplete="name"
                placeholder={translate('signUpForm.namePlaceholder')}
                value={name}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setName(e.target.value)
                }
                autoFocus
                isRequired
                isDisabled={isSubmitting}
                hasError={!!errorMessage}
              />
            </Field>

            <Field label={translate('signUpForm.email')} isRequired>
              <Input
                type="email"
                name="email"
                autoComplete="email"
                placeholder={translate('signUpForm.emailPlaceholder')}
                value={email}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setEmail(e.target.value)
                }
                isRequired
                isDisabled={isSubmitting}
                hasError={!!errorMessage}
              />
            </Field>

            <Field label={translate('signUpForm.password')} isRequired>
              <Input
                type="password"
                name="password"
                autoComplete="new-password"
                placeholder={translate('signUpForm.passwordPlaceholder')}
                minLength={MIN_PASSWORD_LENGTH}
                value={password}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setPassword(e.target.value)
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
                isDisabled={
                  !name.trim() ||
                  !email.trim() ||
                  password.length < MIN_PASSWORD_LENGTH ||
                  isSubmitting
                }
                className={AUTH_PRIMARY_BUTTON_CLASS_NAME}
                withWrapper={false}
              >
                {translate('signUpForm.createAccount')}
              </Button>
            </AuthFormActions>
          </Form>
        </div>
      </AuthFormLayout>
    );
  }

  if (mode === 'magic-link' && !isMagicLinkAvailable) {
    return (
      <AuthFormLayout
        description={translate('signUpForm.magicLinkUnavailableDescription')}
        aside={<AuthShowcaseAside />}
        logoSize="compact"
        title={translate('signUpForm.magicLinkUnavailableTitle')}
      >
        <div className="w-full space-y-3">
          <Button
            asChild
            variant={ButtonVariant.DEFAULT}
            className={AUTH_PRIMARY_BUTTON_CLASS_NAME}
            withWrapper={false}
          >
            <Link href={passwordHref}>
              {translate('signUpForm.signUpWithEmail')}
            </Link>
          </Button>
        </div>
      </AuthFormLayout>
    );
  }

  if (mode === 'magic-link' && isEmailSent) {
    return (
      <AuthFormLayout
        description={translate.rich('signUpForm.magicLinkSent', {
          email,
          strong: (chunks) => <strong>{chunks}</strong>,
        })}
        aside={<AuthShowcaseAside />}
        logoSize="compact"
        title={translate('loginForm.checkEmail')}
      >
        <AuthCheckEmail backHref={chooserHref} />
      </AuthFormLayout>
    );
  }

  if (mode === 'magic-link') {
    return (
      <AuthFormLayout
        description={translate('signUpForm.magicLinkDescription')}
        aside={<AuthShowcaseAside />}
        logoSize="compact"
        title={translate('signUpForm.magicLinkTitle')}
      >
        <div className="w-full space-y-6">
          <Form onSubmit={handleMagicLink}>
            <Field label={translate('signUpForm.email')} isRequired>
              <Input
                type="email"
                name="email"
                autoComplete="email"
                placeholder={translate('signUpForm.emailPlaceholder')}
                value={email}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setEmail(e.target.value)
                }
                autoFocus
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
                isDisabled={!email.trim() || isSubmitting}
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

  return (
    <AuthFormLayout
      description={translate('signUpForm.createDescription')}
      aside={<AuthShowcaseAside />}
      logoSize="compact"
      title={translate('signUpForm.createTitle')}
    >
      <div className="w-full space-y-6">
        <div className="space-y-3">
          {isGoogleSignInAvailable ? (
            <Button
              type="button"
              variant={ButtonVariant.SECONDARY}
              onClick={() => handleSocialSignUp('google')}
              icon={<GoogleColorIcon className="size-4" aria-hidden="true" />}
              isLoading={isSocialSubmitting}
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
              <Link href={magicLinkHref}>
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
            <Link href={passwordHref}>
              <KeyRound className="size-4" aria-hidden="true" />
              <span>{translate('signUpForm.emailPassword')}</span>
            </Link>
          </Button>
        </div>

        {socialErrorMessage ? (
          <InlineMessage className="text-center" tone="error">
            {socialErrorMessage}
          </InlineMessage>
        ) : null}

        <AuthFooterPrompt>
          {translate('signUpForm.alreadyHaveAccount')}{' '}
          <Link href={loginHref} className={AUTH_LINK_CLASS_NAME}>
            {translate('loginForm.signIn')}
          </Link>
        </AuthFooterPrompt>
      </div>
    </AuthFormLayout>
  );
}
