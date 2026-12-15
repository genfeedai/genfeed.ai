'use client';

import { requestPasswordReset } from '@genfeedai/auth-client';
import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { Button } from '@ui/primitives/button';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { MailCheck } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ChangeEvent, type FormEvent, useState } from 'react';
import AuthFormLayout from '@/components/layouts/auth/AuthFormLayout';
import {
  getAuthCallbackURL,
  getAuthFlowHref,
  toAbsolutePasswordResetURL,
} from '../auth-callback-url';
import {
  AUTH_LINK_CLASS_NAME,
  AUTH_PRIMARY_BUTTON_CLASS_NAME,
  AuthFooterPrompt,
  AuthFormActions,
} from '../auth-ui';

export default function ForgotPasswordContent() {
  const translate = useTranslations('common.forgotPasswordForm');
  const translateLogin = useTranslations('common.loginForm');
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isEmailSent, setIsEmailSent] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const callbackURL = getAuthCallbackURL(searchParams);
  const loginHref = getAuthFlowHref(APP_ROUTES.LOGIN_PASSWORD, callbackURL);
  const resetPath = getAuthFlowHref(APP_ROUTES.RESET_PASSWORD, callbackURL);
  const resetRedirectTo = toAbsolutePasswordResetURL(resetPath);

  async function handlePasswordResetRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      const result = await requestPasswordReset({
        email,
        redirectTo: resetRedirectTo,
      });

      if (result?.error) {
        setErrorMessage(
          result.error.message ??
            'Failed to request a reset link. Please try again.',
        );
      } else {
        setIsEmailSent(true);
      }
    } catch {
      setErrorMessage(translate('requestFailed'));
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleBackToForm() {
    setIsEmailSent(false);
    setErrorMessage(null);
  }

  if (isEmailSent) {
    return (
      <AuthFormLayout
        description={translate.rich('sentDescription', {
          email,
          strong: (chunks) => <strong>{chunks}</strong>,
        })}
        logoSize="compact"
        title={translate('checkEmail')}
      >
        <div className="w-full space-y-4 text-center">
          <MailCheck
            className="mx-auto size-8 text-muted-foreground"
            aria-hidden="true"
          />
          <Button
            type="button"
            variant={ButtonVariant.SECONDARY}
            className="h-10 w-full justify-center"
            onClick={handleBackToForm}
            withWrapper={false}
          >
            {translateLogin('back')}
          </Button>
          <AuthFooterPrompt>
            <Link href={loginHref} className={AUTH_LINK_CLASS_NAME}>
              {translateLogin('backToSignIn')}
            </Link>
          </AuthFooterPrompt>
        </div>
      </AuthFormLayout>
    );
  }

  return (
    <AuthFormLayout
      description={translate('description')}
      logoSize="compact"
      title={translate('title')}
    >
      <div className="w-full space-y-6">
        <Form onSubmit={handlePasswordResetRequest}>
          <Field label={translate('email')} isRequired>
            <Input
              type="email"
              name="email"
              autoComplete="email"
              placeholder={translate('emailPlaceholder')}
              value={email}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                setEmail(event.target.value)
              }
              isRequired
              isDisabled={isSubmitting}
              hasError={!!errorMessage}
            />
          </Field>

          {errorMessage ? (
            <InlineMessage tone="error">{errorMessage}</InlineMessage>
          ) : null}

          <AuthFormActions backHref={loginHref}>
            <Button
              type="submit"
              variant={ButtonVariant.DEFAULT}
              isLoading={isSubmitting}
              isDisabled={!email || isSubmitting}
              className={AUTH_PRIMARY_BUTTON_CLASS_NAME}
              withWrapper={false}
            >
              {translate('sendLink')}
            </Button>
          </AuthFormActions>
        </Form>
      </div>
    </AuthFormLayout>
  );
}
