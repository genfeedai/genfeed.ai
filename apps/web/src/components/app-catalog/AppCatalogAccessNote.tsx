import BuyerOnly from '@ui/billing/buyer-only/BuyerOnly';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { AppCatalogAccessNoteProps } from '@/props/apps/organization-apps-page.props';

const LINK_CLASS_NAME = 'ml-1 underline underline-offset-2';

/** Why an app cannot be opened, with the place to change it. */
export default function AppCatalogAccessNote({
  manageModulesHref,
  state,
  subscriptionHref,
}: AppCatalogAccessNoteProps) {
  const translate = useTranslations('common.apps');

  switch (state) {
    case 'organization-disabled':
      return (
        <p className="text-xs text-muted-foreground">
          {translate('organizationDisabled')}
          {manageModulesHref ? (
            <Link className={LINK_CLASS_NAME} href={manageModulesHref}>
              {translate('manageModules')}
            </Link>
          ) : null}
        </p>
      );
    case 'subscription-required':
      return (
        <p className="text-xs text-muted-foreground">
          {translate('subscriptionRequired')}{' '}
          <BuyerOnly>
            <Link className={LINK_CLASS_NAME} href={subscriptionHref}>
              {translate('viewPlans')}
            </Link>
          </BuyerOnly>
        </p>
      );
    case 'unavailable':
      return (
        <p className="text-xs text-muted-foreground">
          {translate('unavailable')}
        </p>
      );
    default:
      return null;
  }
}
