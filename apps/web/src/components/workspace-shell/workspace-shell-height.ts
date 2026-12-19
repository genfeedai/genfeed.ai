import { isProtectedFullHeightRoute } from '@/components/layouts/protected/protected-route-kind';

/**
 * Desktop, and full-height pages at every width, fill the page column that the
 * topbar, banner and page header leave. Other pages on phones keep viewport
 * sizing under the fixed topbar.
 */
export function getWorkspaceShellHeightClasses(normalizedPathname: string) {
  return isProtectedFullHeightRoute(normalizedPathname)
    ? { frame: 'flex min-h-0 flex-1 flex-col', regions: 'min-h-0 flex-1' }
    : {
        frame:
          'min-h-[calc(100dvh-var(--desktop-titlebar-height)-3rem)] md:flex md:min-h-0 md:flex-1 md:flex-col',
        regions:
          'h-[calc(100dvh-var(--desktop-titlebar-height)-3rem)] min-h-0 md:h-auto md:flex-1',
      };
}
