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

export interface ConsentBannerPlacement {
  /** Moves the card where a page keeps controls in the bottom left corner. */
  className?: string;
}

export interface ConsentBannerProps
  extends ConsentBannerCopy,
    ConsentBannerPlacement {
  onAccept: () => void;
  onDecline: () => void;
}

/**
 * Shown to EU visitors until they choose. Both answers are the same size and
 * weight, and neither is pre-selected. Copy comes in as props so the marketing
 * site (no intl provider) and the app (next-intl catalog) share one component.
 */
export default function ConsentBanner({
  className,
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
        'fixed inset-x-3 bottom-3 z-50 rounded-lg border border-border bg-card p-4 text-card-foreground shadow-lg sm:inset-x-auto sm:bottom-4 sm:left-4 sm:w-96',
        className,
      )}
    >
      <h2 id="consent-banner-title" className="text-sm font-semibold">
        {title}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {description}{' '}
        <Link
          className="underline underline-offset-2 hover:text-foreground"
          href={privacyHref}
        >
          {privacyLabel}
        </Link>
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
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
