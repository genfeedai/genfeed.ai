import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import messages from '@app-i18n/page-scopes/admin';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { LayoutProps } from '@props/layout/layout.props';
import { redirect } from 'next/navigation';
import AdminContextSidebar from '@/components/workspace-shell/AdminContextSidebar';
import type { ServerAdminAccess } from '@/server/admin-ip-access.server';
import {
  isPlaywrightAdminDenied,
  isPlaywrightAdminIpDenied,
  isProtectedBootstrapBypassed,
  loadServerAdminAccess,
} from '@/server/protected-bootstrap.server';
import AdminAccessRecovery from './admin-access-recovery';
import AdminAccessRestricted from './admin-access-restricted';

/**
 * Platform admin is gated on `platformRole = SUPERADMIN` only.
 *
 * A previous deployment-mode gate hid every admin page behind a 404 on
 * self-host / local Portless while the app switcher still offered Admin for
 * superadmins — shell chrome without content.
 *
 * The gate reads the JWT's `isSuperAdmin` claim (`loadServerAdminAccess`), not
 * the full bootstrap: it runs on every navigation into `/admin`, and the shell
 * above this layout already loads the bootstrap client-side.
 *
 * Isolated Playwright builds (`PLAYWRIGHT_TEST` /
 * `NEXT_PUBLIC_PLAYWRIGHT_TEST` plus the `__playwright_test` cookie) skip
 * server bootstrap. Treat that as an explicit test superadmin so mocked
 * admin pages render. A client cookie alone does not bypass this gate.
 *
 * A visitor without admin access is redirected to the app root, which resolves
 * their workspace, instead of getting a 404 inside the admin chrome. A super
 * admin on a network outside `ADMIN_ALLOWED_IPS` is told so, with the address
 * to add, because a redirect looks the same as a missing role. When the token
 * exchange failed in transit, nobody knows yet whether the visitor is an admin:
 * the pages stay closed while the recovery asks the server again.
 */
async function playwrightAdminAccess(): Promise<ServerAdminAccess> {
  if (await isPlaywrightAdminDenied()) {
    return { status: 'not-admin' };
  }

  return (await isPlaywrightAdminIpDenied())
    ? { clientIp: '198.51.100.9', status: 'ip-denied' }
    : { status: 'granted' };
}

export default async function AdminLayout({ children }: LayoutProps) {
  const access = (await isProtectedBootstrapBypassed())
    ? await playwrightAdminAccess()
    : await loadServerAdminAccess();

  if (access.status === 'not-admin') {
    // Send the visitor back to their workspace. Rendering a 404 here would
    // leave the admin shell's rails around it.
    redirect(APP_ROUTES.ROOT);
  }

  if (access.status === 'unverified') {
    return (
      <AppPageIntlProvider pages={messages}>
        <AdminAccessRecovery />
      </AppPageIntlProvider>
    );
  }

  if (access.status === 'ip-denied') {
    return (
      <AppPageIntlProvider pages={messages}>
        <AdminAccessRestricted clientIp={access.clientIp} />
      </AppPageIntlProvider>
    );
  }

  return (
    <AppPageIntlProvider pages={messages}>
      {children}
      <AdminContextSidebar />
    </AppPageIntlProvider>
  );
}
