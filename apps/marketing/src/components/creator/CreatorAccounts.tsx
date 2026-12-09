import { formatPlatformLabel } from '@genfeedai/contracts';
import { getPlatformBrand } from '@genfeedai/helpers/ui/platform-icon/platform-icon.helper';
import { addUTMParameters } from '@helpers/utm/utm-builder.helper';
import type { CreatorAccountsProps } from '@props/content/creator.props';
import { focusRingClassName } from '@ui/primitives/focus-ring';
import { Globe } from 'lucide-react';
import SocialAccountLink from './SocialAccountLink';
import { getSocialAppUrl } from './social-app-link';

/**
 * Row sizes for `count` accounts: at most three to a row, and the rows as even
 * as they can be, so a short last row never leaves one lone button. 1 is one
 * full-width button, 2 two halves, 3 three thirds, 4 two and two, 5 three and
 * two, 7 three, two and two.
 */
export function accountRows(count: number): number[] {
  const rows = Math.ceil(count / 3);
  const base = Math.floor(count / rows);
  const extra = count % rows;
  return Array.from({ length: rows }, (_, i) => base + (i < extra ? 1 : 0));
}

/** Grid columns, out of six, a button takes in a row of that many. */
const ROW_SPAN: Record<number, string> = {
  1: 'col-span-6',
  2: 'col-span-3',
  3: 'col-span-2',
};

const BUTTON_CLASS = `inline-flex h-14 w-full items-center justify-center rounded-full transition-opacity hover:opacity-90 ${focusRingClassName}`;

/**
 * The social accounts the creator connected, one button each in the network's
 * own colour with its logo, up to three to a row. No name and no handle: the
 * logo says where it goes, the handle is in the button's label, and no text
 * means no button is wider than another. On a phone, a tap opens the
 * network's app when it has one, and the web page when the app is missing.
 */
export default function CreatorAccounts({
  brand,
  handle,
}: CreatorAccountsProps): React.ReactElement | null {
  const socials = brand.socials ?? [];

  if (socials.length === 0) {
    return null;
  }

  // Six grid columns hold rows of one, two or three buttons alike: a button
  // spans six, three or two of them.
  const spans = accountRows(socials.length).flatMap((size) =>
    Array.from({ length: size }, () => ROW_SPAN[size]),
  );

  return (
    <ul aria-label="Socials" className="grid grid-cols-6 gap-3">
      {socials.map((social, index) => {
        const webUrl = addUTMParameters(social.url, handle);
        const appUrl = getSocialAppUrl(social.platform, social.handle);
        const platform =
          formatPlatformLabel(social.platform) ?? social.platform;
        const brandStyle = getPlatformBrand(social.platform);
        const Icon = brandStyle?.icon ?? Globe;
        // A black brand fill would vanish on a dark page, so it follows the page text colour.
        const isBlack =
          !brandStyle ||
          brandStyle.solidBgColor ===
            'bg-black'; /* design-system-allow-content-color -- compares a network's brand fill */
        const fill = isBlack
          ? 'bg-foreground text-background'
          : `${brandStyle.solidBgColor} ${brandStyle.solidTextColor ?? 'text-white'}`; /* design-system-allow-content-color -- text on a network's brand fill */

        return (
          <li
            className={spans[index]}
            key={`${social.platform}:${social.handle}`}
          >
            <SocialAccountLink
              appUrl={appUrl}
              className={`${BUTTON_CLASS} ${fill}`}
              label={`${platform}: @${social.handle}`}
              webUrl={webUrl}
            >
              <Icon aria-hidden="true" className="size-6" />
            </SocialAccountLink>
          </li>
        );
      })}
    </ul>
  );
}
