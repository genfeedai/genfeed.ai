'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import type { NewsletterSubscribeFormProps } from '@props/content/newsletter.props';
import { Button } from '@ui/primitives/button';
import { Form } from '@ui/primitives/form';
import {
  InputGroup,
  InputGroupInput,
  inputGroupButtonClassName,
} from '@ui/primitives/input-group';
import { Text } from '@ui/typography/text';
import { useEarlyInput } from '@web-hooks/ui/use-early-input';
import { useChromeCopy } from '@website-src/i18n/locale-context';
import { ArrowRight, Check, Mail } from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { loadPublicService } from '../../api/load-public-service';

type SubscribeState = 'idle' | 'sending' | 'sent' | 'error';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Email sign-up for a brand's newsletter (#9665, #9728). Double opt-in: the
 * reader gets a confirmation email, and the form says the same thing whether
 * or not the address was already on the list.
 */
export default function NewsletterSubscribeForm({
  brandHandle,
  brandId,
  className,
  description,
  isFooter = false,
  pastIssuesHref,
  pastIssuesLabel,
  source,
  sourceRef,
  title,
}: NewsletterSubscribeFormProps) {
  const copy = useChromeCopy().footer;
  const [email, setEmail] = useState('');
  const emailRef = useEarlyInput(setEmail);
  const [state, setState] = useState<SubscribeState>('idle');

  async function resolveBrandId(): Promise<string | null> {
    if (brandId) return brandId;
    if (!brandHandle) return null;
    const service = await loadPublicService();
    const brand = await service.findPublicProfileBySlug(brandHandle);
    return brand?.id ?? null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = email.trim();
    if (!EMAIL_PATTERN.test(trimmed) || state === 'sending') return;
    setState('sending');
    try {
      const targetBrandId = await resolveBrandId();
      if (!targetBrandId) throw new Error('Newsletter brand not found');
      const service = await loadPublicService();
      await service.subscribeToNewsletter({
        brandId: targetBrandId,
        email: trimmed,
        source,
        ...(sourceRef ? { sourceRef } : {}),
      });
      setState('sent');
    } catch {
      setState('error');
    }
  }

  const isValid = EMAIL_PATTERN.test(email.trim());

  return (
    <div className={className}>
      {title ? (
        <Text
          as="h3"
          className={cn(
            'mb-2 flex items-center gap-2 font-semibold text-foreground',
            isFooter ? 'text-xs' : 'text-sm',
          )}
        >
          {isFooter ? <Mail className="size-4" /> : null}
          {title}
        </Text>
      ) : null}
      {description ? (
        <Text as="p" className="mb-3 text-sm leading-6 text-muted-foreground">
          {description}
        </Text>
      ) : null}
      {state === 'sent' ? (
        <Text
          as="p"
          className="flex min-h-12 items-center gap-2 text-sm text-foreground sm:min-h-10"
          role="status"
        >
          <Check className="size-4 shrink-0 text-success" />
          {copy.subscribeSent}
        </Text>
      ) : (
        <Form
          aria-label={copy.subscribeByEmail}
          spacing="none"
          onSubmit={(event) => void handleSubmit(event)}
        >
          {/* One field with the submit arrow inside it, so Enter and the arrow
              do the same thing. 48px tall on phones (a 44px+ button inside the border), 40px from `sm`. */}
          <InputGroup
            className={cn(
              'h-12 sm:h-10',
              state === 'error'
                ? 'border-destructive'
                : 'focus-within:border-border-strong',
            )}
          >
            <InputGroupInput
              ref={emailRef}
              aria-label={copy.emailAddress}
              autoComplete="email"
              className="px-2.5"
              size="lg"
              hasError={state === 'error'}
              maxLength={254}
              placeholder={copy.emailPlaceholder}
              required
              type="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (state === 'error') setState('idle');
              }}
            />
            <Button
              ariaLabel={copy.subscribe}
              className={cn(inputGroupButtonClassName, 'h-full w-11 sm:w-9')}
              icon={<ArrowRight className="size-4" />}
              isDisabled={!isValid}
              isLoading={state === 'sending'}
              size={ButtonSize.ICON}
              type="submit"
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
          </InputGroup>
        </Form>
      )}
      {state === 'error' ? (
        <Text as="p" className="mt-2 text-sm text-destructive" role="alert">
          {copy.subscribeError}
        </Text>
      ) : null}
      {pastIssuesHref && pastIssuesLabel ? (
        <Link
          className="mt-2 inline-flex min-h-10 items-center text-sm text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground sm:mt-3 sm:min-h-0"
          href={pastIssuesHref}
        >
          {pastIssuesLabel}
        </Link>
      ) : null}
    </div>
  );
}
