'use client';

import { useSidebarNavigation } from '@genfeedai/contexts/ui/sidebar-navigation-context';
import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTE_PREFIXES, APP_ROUTES } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { Button } from '@ui/primitives/button';
import Link from 'next/link';

interface TopbarBreadcrumbsProps {
  /** Used when the active sidebar item has no group (e.g. workspace root nav). */
  fallbackRootLabel?: string;
  /** Override the first segment label (e.g. "Admin" when no BrandProvider) */
  rootLabel?: string;
}

/**
 * TopbarBreadcrumbs — compact topbar breadcrumbs.
 * Reads group + page from SidebarNavigationContext.
 * Format: Group / Page (optional parent in the middle).
 * Root/parent segments become links when the registry supplies hrefs.
 */
export default function TopbarBreadcrumbs({
  fallbackRootLabel,
  rootLabel,
}: TopbarBreadcrumbsProps) {
  const {
    activeGroupId,
    breadcrumbPageLabel,
    breadcrumbParentHref,
    breadcrumbParentLabel,
    breadcrumbRootHref,
    breadcrumbRootLabel,
    exitNestedGroup,
    nestedGroupId,
  } = useSidebarNavigation();
  const { href } = useOrgUrl();

  const rootSegmentLabel =
    rootLabel || breadcrumbRootLabel || fallbackRootLabel;
  const canExitNestedGroup = Boolean(
    activeGroupId && breadcrumbPageLabel && nestedGroupId,
  );
  // A section with a single page shares its name: show it once, as the page.
  const isSinglePageSection =
    !breadcrumbParentLabel &&
    !canExitNestedGroup &&
    breadcrumbPageLabel === rootSegmentLabel;
  const groupLabel = isSinglePageSection ? undefined : rootSegmentLabel;
  // Admin pages live outside any organization or brand.
  const getCrumbHref = (path: string) =>
    path === APP_ROUTES.ADMIN.ROOT ||
    path.startsWith(`${APP_ROUTE_PREFIXES.ADMIN}/`)
      ? path
      : href(path);
  const rootLinkHref = breadcrumbRootHref
    ? getCrumbHref(breadcrumbRootHref)
    : undefined;
  const parentLinkHref = breadcrumbParentHref
    ? getCrumbHref(breadcrumbParentHref)
    : undefined;

  if (!groupLabel && !breadcrumbParentLabel && !breadcrumbPageLabel) {
    return null;
  }

  const segmentClass =
    'max-w-truncate-lg truncate font-semibold text-foreground/50';
  const linkClass = cn(
    segmentClass,
    'transition-colors duration-150 hover:text-foreground/80',
    'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:rounded-sm',
  );

  return (
    <nav
      className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-sm"
      aria-label="Breadcrumb"
    >
      {groupLabel && breadcrumbPageLabel && canExitNestedGroup ? (
        <Button
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
          onClick={exitNestedGroup}
          className={cn(
            'font-medium text-foreground/50 transition-colors duration-150 hover:text-foreground/80',
            'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:rounded-sm',
          )}
        >
          {groupLabel}
        </Button>
      ) : groupLabel && rootLinkHref ? (
        <Link href={rootLinkHref} className={linkClass}>
          {groupLabel}
        </Link>
      ) : groupLabel ? (
        <span className={segmentClass}>{groupLabel}</span>
      ) : null}

      {groupLabel && (breadcrumbParentLabel || breadcrumbPageLabel) ? (
        <span aria-hidden="true" className="select-none text-muted-foreground">
          /
        </span>
      ) : null}

      {breadcrumbParentLabel ? (
        <>
          {parentLinkHref ? (
            <Link href={parentLinkHref} className={linkClass}>
              {breadcrumbParentLabel}
            </Link>
          ) : (
            <span className={segmentClass}>{breadcrumbParentLabel}</span>
          )}
          {breadcrumbPageLabel ? (
            <span
              aria-hidden="true"
              className="select-none text-muted-foreground"
            >
              /
            </span>
          ) : null}
        </>
      ) : null}

      {breadcrumbPageLabel ? (
        <span className="max-w-truncate-lg truncate font-semibold text-foreground">
          {breadcrumbPageLabel}
        </span>
      ) : null}
    </nav>
  );
}
