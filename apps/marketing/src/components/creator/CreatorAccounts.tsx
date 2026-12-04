import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import { addUTMParameters } from '@helpers/utm/utm-builder.helper';
import type { CreatorAccountsProps } from '@props/content/creator.props';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { buttonVariants } from '@ui/primitives/button.variants';
import { ArrowUpRight } from 'lucide-react';
import SocialAccountLink from './SocialAccountLink';
import { getSocialAppUrl } from './social-app-link';

const ACCOUNT_BUTTON_CLASS =
  'h-14 w-full justify-start gap-3 rounded-full px-4 text-base font-semibold';

/**
 * The social accounts the creator connected, one full-width button each: the
 * account's picture with its platform logo on the corner, the platform and the
 * @handle. On a phone, a tap opens the network's app when it has one, and the
 * web page when the app is missing.
 */
export default function CreatorAccounts({
  brand,
  handle,
}: CreatorAccountsProps): React.ReactElement | null {
  const socials = brand.socials ?? [];

  if (socials.length === 0) {
    return null;
  }

  return (
    <ul aria-label="Socials" className="flex flex-col gap-3">
      {socials.map((social) => {
        const webUrl = addUTMParameters(social.url, handle);
        const appUrl = getSocialAppUrl(social.platform, social.handle);
        const platform =
          formatPlatformLabel(social.platform) ?? social.platform;

        return (
          <li key={`${social.platform}:${social.handle}`}>
            <SocialAccountLink
              appUrl={appUrl}
              className={buttonVariants({
                className: ACCOUNT_BUTTON_CLASS,
                size: ButtonSize.LG,
                variant: ButtonVariant.SECONDARY,
              })}
              label={`${platform}: @${social.handle}`}
              webUrl={webUrl}
            >
              <ConnectedAccountAvatar
                account={{
                  avatarUrl: brand.logoUrl,
                  handle: social.handle,
                  platform: social.platform,
                }}
                isDecorative
                size="md"
              />
              <span className="flex-1 text-left">{platform}</span>
              <span className="truncate text-sm font-normal text-foreground/60">
                @{social.handle}
              </span>
              <ArrowUpRight
                aria-hidden="true"
                className="size-4 shrink-0 text-foreground/50"
              />
            </SocialAccountLink>
          </li>
        );
      })}
    </ul>
  );
}
