'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  EVENT_PAGES,
  type EventPageConfig,
} from '@genfeedai/contracts/constants';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Progress } from '@ui/primitives/progress';
import { fillCopy } from '@website-src/i18n/copy/christmas';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { useMemo, useState } from 'react';
import {
  EventApiError,
  type EventCheckoutSession,
  getEventCheckoutSession,
} from './christmas-api';
import ChristmasLegalLinks from './christmas-legal-links';
import ChristmasPageViewed from './christmas-page-viewed';
import { createPollStore, usePollSnapshot } from './christmas-poll-store';
import ChristmasPurchaseTracked from './christmas-purchase-tracked';
import ChristmasResendDialog from './christmas-resend-dialog';
import ChristmasReveal from './christmas-reveal';

const POLL_MS = 3000;
const MAX_POLLS = 100;

export interface ChristmasThanksProps {
  /** The prices the API served, so the reported value is what the buyer paid. */
  config: EventPageConfig;
  copy: ChristmasCopy;
  locale: MarketingLocale;
  sessionId?: string;
}

/**
 * After Stripe: the page the buyer lands on. It follows the order from paid to
 * ready and then says "check your email": the private link is only ever sent
 * to the address that paid, never shown here.
 */
export default function ChristmasThanks({
  config,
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

  const isReady = session?.status === 'ready';
  const hasFailedPhotos = session?.status === 'failed';
  const email = session?.emailMasked ?? copy.thanks.unknown;
  const photos = session?.photos ?? [];
  const doneCount = photos.filter((photo) => photo.status === 'ready').length;
  // A partly failed order still shows the photos that came out.
  const isFailed = hasFailedPhotos && doneCount === 0;

  return (
    <div className="container mx-auto max-w-2xl px-6 pb-16 pt-4">
      <ChristmasPageViewed surface="thanks" />
      {session && !isFailed && photos.length > 0 ? (
        <ChristmasPurchaseTracked
          config={config}
          locale={locale}
          photoCount={photos.length}
        />
      ) : null}
      {isUnknown ? (
        <>
          <h1 className="text-4xl font-semibold leading-tight tracking-tight">
            {copy.thanks.heading}
          </h1>
          <p className="mt-3 text-foreground/70">{copy.thanks.noSession}</p>
        </>
      ) : (
        <>
          <h1 className="text-4xl font-semibold leading-tight tracking-tight">
            {isReady ? copy.thanks.readyHeading : copy.thanks.makingHeading}
          </h1>
          <InlineMessage className="mt-3" tone="muted">
            {hasFailedPhotos
              ? copy.thanks.failed
              : fillCopy(isReady ? copy.thanks.readyBody : copy.thanks.body, {
                  email,
                })}
          </InlineMessage>
          {photos.length > 0 && !isFailed ? (
            <div className="mt-5">
              <Progress
                aria-label={fillCopy(copy.thanks.progress, {
                  done: doneCount,
                  total: photos.length,
                })}
                value={Math.round((doneCount / photos.length) * 100)}
              />
              <p className="mt-2 text-sm text-foreground/60">
                {fillCopy(copy.thanks.progress, {
                  done: doneCount,
                  total: photos.length,
                })}
              </p>
            </div>
          ) : null}
          {isFailed ? null : (
            <ChristmasReveal
              copy={copy}
              looks={EVENT_PAGES.christmas.looks}
              photos={photos}
            />
          )}
        </>
      )}

      <Button
        className="mt-4"
        onClick={() => setIsResendOpen(true)}
        size={ButtonSize.SM}
        textTransform="none"
        variant={ButtonVariant.LINK}
      >
        {copy.footer.resend}
      </Button>
      <ChristmasLegalLinks className="mt-8" copy={copy} />
      <ChristmasResendDialog
        copy={copy}
        locale={locale}
        onOpenChange={setIsResendOpen}
        open={isResendOpen}
      />
    </div>
  );
}
