'use client';

import { resetPassword } from '@genfeedai/auth-client';
import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { Button } from '@ui/primitives/button';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { CircleCheck, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ChangeEvent, type FormEvent, useState } from 'react';
import AuthFormLayout from '@/components/layouts/auth/AuthFormLayout';
import { getAuthCallbackURL, getAuthFlowHref } from '../auth-callback-url';
import {
  AUTH_LINK_CLASS_NAME,
  AUTH_PRIMARY_BUTTON_CLASS_NAME,
} from '../auth-ui';

const MIN_PASSWORD_LENGTH = 8;

function getTokenErrorMessage(
  errorCode: string | null,
  translate: ReturnType<typeof useTranslations>,
): string {
  if (errorCode) {
    return translate('linkInvalidOrExpired');
  }

  return translate('linkMissingToken');
}

export default function ResetPasswordContent() {
  const translate = useTranslations('common.resetPasswordForm');
  const searchParams = useSearchParams();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResetComplete, setIsResetComplete] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const token = searchParams.get('token');
  const tokenError = searchParams.get('error');
  const callbackURL = getAuthCallbackURL(searchParams);
  const forgotPasswordHref = getAuthFlowHref(
    APP_ROUTES.FORGOT_PASSWORD,
    callbackURL,
  );
  const loginHref = getAuthFlowHref(APP_ROUTES.LOGIN_PASSWORD, callbackURL);
  const hasRecoverableTokenError = Boolean(tokenError || !token);

  async function handlePasswordReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (!token) {
      setErrorMessage(getTokenErrorMessage(tokenError, translate));
      return;
    }

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setErrorMessage(translate('passwordTooShort'));
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage(translate('passwordsDoNotMatch'));
      return;
    }

    setIsSubmitting(true);

    try {
      const result = await resetPassword({
        newPassword,
        token,
      });

      if (result?.error) {
        setErrorMessage(result.error.message ?? translate('resetFailed'));
      } else {
        setIsResetComplete(true);
      }
    } catch {
      setErrorMessage(translate('resetFailed'));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (isResetComplete) {
    return (
      <AuthFormLayout
        description={translate('doneDescription')}
        logoSize="compact"
        title={translate('doneTitle')}
      >
        <div className="w-full space-y-4 text-center">
          <CircleCheck
            className="mx-auto size-8 text-muted-foreground"
            aria-hidden="true"
          />
          <Button
            asChild
            variant={ButtonVariant.DEFAULT}
            className={AUTH_PRIMARY_BUTTON_CLASS_NAME}
            withWrapper={false}
          >
            <Link href={loginHref}>{translate('signIn')}</Link>
          </Button>
        </div>
      </AuthFormLayout>
    );
  }

  if (hasRecoverableTokenError) {
    return (
      <AuthFormLayout
        description={getTokenErrorMessage(tokenError, translate)}
        logoSize="compact"
        title={translate('expiredTitle')}
      >
        <div className="w-full space-y-4 text-center">
          <RotateCcw
            className="mx-auto size-8 text-muted-foreground"
            aria-hidden="true"
          />
          <Button
            asChild
            variant={ButtonVariant.DEFAULT}
            className={AUTH_PRIMARY_BUTTON_CLASS_NAME}
            withWrapper={false}
          >
            <Link href={forgotPasswordHref}>{translate('requestNewLink')}</Link>
          </Button>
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
        <Form onSubmit={handlePasswordReset}>
          <Field label={translate('newPassword')} isRequired>
            <Input
              type="password"
              name="new-password"
              autoComplete="new-password"
              placeholder={translate('newPasswordPlaceholder')}
              value={newPassword}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                setNewPassword(event.target.value)
              }
              isRequired
              isDisabled={isSubmitting}
              hasError={!!errorMessage}
            />
          </Field>

          <Field label={translate('confirmPassword')} isRequired>
            <Input
              type="password"
              name="confirm-password"
              autoComplete="new-password"
              placeholder={translate('confirmPasswordPlaceholder')}
              value={confirmPassword}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                setConfirmPassword(event.target.value)
              }
              isRequired
              isDisabled={isSubmitting}
              hasError={!!errorMessage}
            />
          </Field>

          {errorMessage ? (
            <div className="space-y-2">
              <InlineMessage tone="error">{errorMessage}</InlineMessage>
              <Link href={forgotPasswordHref} className={AUTH_LINK_CLASS_NAME}>
                {translate('requestNewLink')}
              </Link>
            </div>
          ) : null}

          <Button
            type="submit"
            variant={ButtonVariant.DEFAULT}
            isLoading={isSubmitting}
            isDisabled={
              !newPassword || !confirmPassword || isSubmitting || !token
            }
            className={AUTH_PRIMARY_BUTTON_CLASS_NAME}
            withWrapper={false}
          >
            {translate('resetPassword')}
          </Button>
        </Form>
      </div>
    </AuthFormLayout>
  );
}
