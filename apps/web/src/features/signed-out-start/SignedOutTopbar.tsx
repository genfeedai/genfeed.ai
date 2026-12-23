'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { TopbarProps } from '@props/navigation/topbar.props';
import TopbarLogo from '@ui/topbars/logo/TopbarLogo';
import AppTopbarFrame from '@/components/shell/AppTopbarFrame';
import TopbarBreadcrumbs from '@/components/topbars/breadcrumbs/TopbarBreadcrumbs';
import SignedOutAccountLinks from './SignedOutAccountLinks';

/** The app's top bar with the ways into an account where the account's go. */
export default function SignedOutTopbar({
  isBesideMenu,
  isMenuOpen,
  onMenuToggle,
}: TopbarProps) {
  return (
    <AppTopbarFrame
      breadcrumb={<TopbarBreadcrumbs />}
      isBesideMenu={isBesideMenu}
      isMenuOpen={isMenuOpen}
      onMenuToggle={onMenuToggle}
      scope={<TopbarLogo logoHref={APP_ROUTES.LOGIN_START} size="compact" />}
      trailing={<SignedOutAccountLinks />}
    />
  );
}
