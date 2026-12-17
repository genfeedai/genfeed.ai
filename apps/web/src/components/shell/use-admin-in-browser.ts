import { useOptionalUser } from '@genfeedai/contexts/user/user-context/user-context';
import { PlatformRole } from '@genfeedai/contracts';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';

export function useAdminInBrowser(isSuperAdmin: boolean): boolean {
  const isDesktop = useIsDesktopClient();
  const hasPlatformRole =
    useOptionalUser()?.currentUser?.platformRole === PlatformRole.SUPERADMIN;
  // Super-admin power is judged on the caller's IP. Desktop reaches the API
  // through the app origin's `/v1` rewrite, which hides that address, so the
  // API never grants it there. The account role still earns the Admin entry,
  // and it opens in the system browser, where the address is the member's own.
  return isDesktop && hasPlatformRole && !isSuperAdmin;
}
