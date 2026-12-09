'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { fillCopy } from '@website-src/i18n/copy/christmas';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { Check } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  EventApiError,
  type EventCheckoutSession,
  getEventCheckoutSession,
} from './christmas-api';
import ChristmasDiscoverLink from './christmas-discover-link';
import ChristmasPageViewed from './christmas-page-viewed';
import { createPollStore, usePollSnapshot } from './christmas-poll-store';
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
  const sessionStore = useMemo(
    () =>
      sessionId
        ? createPollStore<EventCheckoutSession>({
            fetch: () => getEventCheckoutSession(sessionId),
            intervalMs: POLL_MS,
            isDone: (next) =>
              next.status === 'ready' || next.status === 'failed',
            isGone: (error) =>
              error instanceof EventApiError && error.status === 404,
            maxPolls: MAX_POLLS,
          })
        : null,
    [sessionId],
  );
  const { data: session, status } = usePollSnapshot(sessionStore);
  const isUnknown = !sessionId || status === 'gone';
  const [isResendOpen, setIsResendOpen] = useState(false);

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

      <Card
        className="mt-10"
        padding={CardPadding.XL}
        variant={CardVariant.BORDERED}
      >
        <h2 className="text-xl font-semibold">{copy.photos.discoverTitle}</h2>
        <p className="mt-1.5 text-foreground/70">{copy.photos.discoverBody}</p>
        <ChristmasDiscoverLink
          className="mt-4 w-full sm:w-auto"
          surface="thanks"
          variant={ButtonVariant.SECONDARY}
        >
          {copy.photos.discoverCta}
        </ChristmasDiscoverLink>
      </Card>
      <Button
        className="mt-4"
        onClick={() => setIsResendOpen(true)}
        size={ButtonSize.SM}
        textTransform="none"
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
