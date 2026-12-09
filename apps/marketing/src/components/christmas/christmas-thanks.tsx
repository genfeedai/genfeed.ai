'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { fillCopy } from '@website-src/i18n/copy/christmas';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  EventApiError,
  type EventCheckoutSession,
  getEventCheckoutSession,
} from './christmas-api';
import ChristmasDiscoverLink from './christmas-discover-link';
import ChristmasPageViewed from './christmas-page-viewed';
import ChristmasResendDialog from './christmas-resend-dialog';

const POLL_MS = 3000;
const MAX_POLLS = 100;

export interface ChristmasThanksProps {
  copy: ChristmasCopy;
  locale: MarketingLocale;
  sessionId?: string;
}

/** 0 reading, 1 styling, 2 finishing, 3 done. */
function progressOf(session: EventCheckoutSession | null): number {
  if (!session) return 0;
  if (session.status === 'ready') return 3;
  if (session.status === 'generating') return 1;
  return 0;
}

/**
 * After Stripe: the page the buyer lands on. It follows the order from paid to
 * ready and then says "check your email": the private link is only ever sent
 * to the address that paid, never shown here.
 */
export default function ChristmasThanks({
  copy,
  locale,
  sessionId,
}: ChristmasThanksProps): React.ReactElement {
  const [session, setSession] = useState<EventCheckoutSession | null>(null);
  const [isUnknown, setIsUnknown] = useState(!sessionId);
  const [isResendOpen, setIsResendOpen] = useState(false);

  // use-effect-audit: ignore polls the checkout session until the photos are ready and clears the timer on unmount
  useEffect(() => {
    if (!sessionId) {
      return;
    }
    let isCancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll(attempt: number) {
      try {
        const next = await getEventCheckoutSession(sessionId as string);
        if (isCancelled) return;
        setSession(next);
        if (next.status === 'ready' || next.status === 'failed') return;
      } catch (error) {
        if (isCancelled) return;
        if (error instanceof EventApiError && error.status === 404) {
          setIsUnknown(true);
          return;
        }
      }
      if (attempt < MAX_POLLS) {
        timer = setTimeout(() => void poll(attempt + 1), POLL_MS);
      }
    }

    void poll(0);
    return () => {
      isCancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [sessionId]);

  const progress = progressOf(session);
  const isReady = session?.status === 'ready';
  const isFailed = session?.status === 'failed';
  const email = session?.emailMasked ?? copy.thanks.unknown;

  return (
    <div className="container mx-auto max-w-xl px-6 pb-16 pt-4">
      <ChristmasPageViewed surface="thanks" />
      {isUnknown ? (
        <>
          <h1 className="text-4xl font-semibold leading-tight tracking-[-0.02em]">
            {copy.thanks.heading}
          </h1>
          <p className="mt-3 text-foreground/70">{copy.thanks.noSession}</p>
        </>
      ) : (
        <>
          <p className="flex items-center gap-2 text-sm font-semibold text-success">
            <Check aria-hidden="true" className="size-4" />
            {copy.thanks.paid}
          </p>
          <h1 className="mt-2 text-4xl font-semibold leading-tight tracking-[-0.02em]">
            {isReady ? copy.thanks.readyHeading : copy.thanks.heading}
          </h1>
          <p className="mt-3 text-foreground/70" role="status">
            {isFailed
              ? copy.thanks.failed
              : fillCopy(isReady ? copy.thanks.readyBody : copy.thanks.body, {
                  email,
                })}
          </p>
          {isFailed ? null : (
            <ol className="mt-6 flex flex-col gap-3.5">
              {copy.thanks.steps.map((label, index) => {
                const isDone = index < progress;
                const isActive = index === progress;
                return (
                  <li
                    className={
                      isDone || isActive
                        ? 'flex items-center gap-3 text-foreground'
                        : 'flex items-center gap-3 text-foreground/40'
                    }
                    key={label}
                  >
                    <span
                      className={
                        isDone
                          ? 'flex size-6 items-center justify-center rounded-full bg-foreground text-background'
                          : 'flex size-6 items-center justify-center rounded-full border border-foreground/40'
                      }
                    >
                      {isDone ? (
                        <Check aria-hidden="true" className="size-3.5" />
                      ) : null}
                    </span>
                    {label}
                  </li>
                );
              })}
            </ol>
          )}
          {isReady ? null : (
            <p className="mt-6 text-sm text-foreground/60">
              {copy.thanks.keepOpen}
            </p>
          )}
        </>
      )}

      <div className="mt-10 rounded-2xl border border-border bg-card p-6">
        <h2 className="text-xl font-semibold">{copy.photos.discoverTitle}</h2>
        <p className="mt-1.5 text-foreground/70">{copy.photos.discoverBody}</p>
        <ChristmasDiscoverLink
          className="mt-4 w-full sm:w-auto"
          surface="thanks"
          variant={ButtonVariant.SECONDARY}
        >
          {copy.photos.discoverCta}
        </ChristmasDiscoverLink>
      </div>
      <Button
        className="mt-4 normal-case"
        onClick={() => setIsResendOpen(true)}
        size={ButtonSize.SM}
        variant={ButtonVariant.LINK}
      >
        {copy.footer.resend}
      </Button>
      <ChristmasResendDialog
        copy={copy}
        locale={locale}
        onOpenChange={setIsResendOpen}
        open={isResendOpen}
      />
    </div>
  );
}
