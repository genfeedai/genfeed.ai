import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import ChristmasDiscoverLink from './christmas-discover-link';
import { OpenChristmasResendButton } from './christmas-flow-buttons';
import ChristmasLegalLinks from './christmas-legal-links';

export interface ChristmasFooterProps {
  copy: ChristmasCopy;
}

/** The buyer's way back to their link, Genfeed, and the legal pages. */
export default function ChristmasFooter({
  copy,
}: ChristmasFooterProps): React.ReactElement {
  return (
    <footer className="container mx-auto flex flex-col items-center gap-3 px-6 pb-12 text-center text-sm text-foreground/70">
      <OpenChristmasResendButton
        className="h-11 normal-case sm:h-8"
        size={ButtonSize.SM}
        variant={ButtonVariant.LINK}
      >
        {copy.footer.resend}
      </OpenChristmasResendButton>
      <div className="flex items-center gap-1.5 text-xs text-foreground/50">
        {copy.genfeed.kicker}
        <ChristmasDiscoverLink
          size={ButtonSize.INLINE}
          surface="landing"
          textTransform="none"
          variant={ButtonVariant.LINK}
        >
          {copy.genfeed.cta}
        </ChristmasDiscoverLink>
      </div>
      <ChristmasLegalLinks copy={copy} />
    </footer>
  );
}
