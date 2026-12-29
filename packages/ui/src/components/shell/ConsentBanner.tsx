import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import Link from 'next/link';

export interface ConsentBannerCopy {
  title: string;
  description: string;
  privacyHref: string;
  privacyLabel: string;
  acceptLabel: string;
  declineLabel: string;
}

export interface ConsentBannerProps extends ConsentBannerCopy {
  /** A bar in the page instead of a card floating over it. */
  isInline: boolean;
  onAccept: () => void;
  onDecline: () => void;
}

/**
 * Shown to EU visitors until they choose. Both answers are the same size and
 * weight, and neither is pre-selected. Copy comes in as props so the marketing
 * site (no intl provider) and the app (next-intl catalog) share one component.
 */
export default function ConsentBanner({
  isInline,
  title,
  description,
  privacyHref,
  privacyLabel,
  acceptLabel,
  declineLabel,
  onAccept,
  onDecline,
}: ConsentBannerProps) {
  return (
    <section
      aria-labelledby="consent-banner-title"
      className={cn(
        'border-border bg-card p-3 text-card-foreground sm:p-4',
        isInline
          ? 'border-b sm:flex sm:items-center sm:gap-6 sm:py-3'
          : 'fixed inset-x-3 bottom-3 z-50 rounded-lg border shadow-lg sm:inset-x-auto sm:bottom-4 sm:left-4 sm:w-96',
      )}
    >
      <div className={cn(isInline && 'sm:min-w-0 sm:flex-1')}>
        <h2 id="consent-banner-title" className="text-sm font-semibold">
          {title}
        </h2>
        <p className="mt-1 text-xs leading-4 text-muted-foreground sm:text-sm sm:leading-5">
          {description}{' '}
          <Link
            className="underline underline-offset-2 hover:text-foreground"
            href={privacyHref}
          >
            {privacyLabel}
          </Link>
        </p>
      </div>
      <div
        className={cn(
          'mt-2 grid grid-cols-2 gap-2 sm:mt-3',
          isInline && 'sm:mt-0 sm:shrink-0',
        )}
      >
        <Button
          type="button"
          variant={ButtonVariant.SECONDARY}
          size={ButtonSize.SM}
          className="h-11 w-full sm:h-8"
          withWrapper={false}
          onClick={onDecline}
        >
          {declineLabel}
        </Button>
        <Button
          type="button"
          variant={ButtonVariant.DEFAULT}
          size={ButtonSize.SM}
          className="h-11 w-full sm:h-8"
          withWrapper={false}
          onClick={onAccept}
        >
          {acceptLabel}
        </Button>
      </div>
    </section>
  );
}
