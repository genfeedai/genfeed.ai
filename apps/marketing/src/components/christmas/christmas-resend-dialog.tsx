'use client';

import { ButtonSize } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import Spinner from '@ui/primitives/spinner';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { type FormEvent, useState } from 'react';
import { CHRISTMAS_SLUG, resendEventLink } from './christmas-api';
import { EMAIL_PATTERN } from './christmas-format';
import { useEventTurnstile } from './use-event-turnstile';

export interface ChristmasResendDialogProps {
  copy: ChristmasCopy;
  locale: MarketingLocale;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/**
 * "Lost the link?": the buyer types the checkout email and we send the private
 * link again. The answer is the same whether or not a purchase exists, so the
 * form cannot be used to find out who bought.
 */
export default function ChristmasResendDialog({
  copy,
  locale,
  onOpenChange,
  open,
}: ChristmasResendDialogProps): React.ReactElement {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const getTurnstileToken = useEventTurnstile();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = email.trim();
    if (!EMAIL_PATTERN.test(trimmed)) {
      setError(copy.resend.emailError);
      return;
    }
    setError('');
    setState('sending');
    try {
      const turnstileToken = await getTurnstileToken();
      await resendEventLink({
        email: trimmed,
        locale,
        slug: CHRISTMAS_SLUG,
        turnstileToken,
      });
      setState('sent');
    } catch {
      // Nothing about the address is revealed; a failure reads as "try again".
      setState('idle');
      setError(copy.checkout.failed);
    }
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-md" showCloseButton>
        <DialogHeader>
          <DialogTitle className="text-2xl">{copy.resend.title}</DialogTitle>
          <DialogDescription>{copy.resend.body}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {state === 'sent' ? (
            <p className="text-sm text-success" role="status">
              {copy.resend.sent}
            </p>
          ) : (
            <Form noValidate onSubmit={(event) => void handleSubmit(event)}>
              <Input
                autoComplete="email"
                className="h-11 md:h-8"
                hasError={Boolean(error)}
                id="christmas-resend-email"
                inputMode="email"
                label={copy.resend.emailLabel}
                name="email"
                onChange={(event) => setEmail(event.target.value)}
                placeholder={copy.checkout.emailPlaceholder}
                type="email"
                value={email}
              />
              {error ? (
                <p className="text-sm text-destructive" role="alert">
                  {error}
                </p>
              ) : null}
              <Button
                disabled={state === 'sending'}
                size={ButtonSize.PUBLIC}
                type="submit"
              >
                {state === 'sending' ? (
                  <Spinner className="size-4" />
                ) : (
                  copy.resend.send
                )}
              </Button>
            </Form>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
