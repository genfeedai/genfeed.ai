'use client';

import { useSidebarNavigation } from '@genfeedai/contexts/ui/sidebar-navigation-context';
import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useCrumbHref } from '@genfeedai/hooks/navigation/use-crumb-href';
import { Button } from '@ui/primitives/button';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import Link from 'next/link';
import { truncateBreadcrumbLabel } from '@/components/layouts/protected/app-protected-layout.breadcrumb';

function breadcrumbText(label: string) {
  const visible = truncateBreadcrumbLabel(label);
  return visible === label ? (
    label
  ) : (
    <>
      <span aria-hidden="true">{visible}</span>
      <span className="sr-only">{label}</span>
    </>
  );
}

/**
 * On a narrow page row a conversation title after the breadcrumb takes the
 * room of the section and the page: the way back to the list stays.
 */
const YIELDS_TO_TITLE_CLASS =
  '@max-2xl/topbar-page:group-has-[[data-breadcrumb-slot]:not(:empty)]/breadcrumb:hidden';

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
  const getCrumbHref = useCrumbHref();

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
      className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-sm max-md:[&>:not([aria-current])]:hidden"
      aria-label="Breadcrumb"
    >
      <span className={cn('contents', YIELDS_TO_TITLE_CLASS)}>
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
          <span
            aria-hidden="true"
            className="select-none text-muted-foreground"
          >
            /
          </span>
        ) : null}
      </span>

      {breadcrumbParentLabel ? (
        <>
          <SimpleTooltip
            label={breadcrumbParentLabel}
            position="bottom"
            contentClassName="max-w-xs break-words"
          >
            {parentLinkHref ? (
              <Link
                href={parentLinkHref}
                aria-label={breadcrumbParentLabel}
                className={linkClass}
              >
                {truncateBreadcrumbLabel(breadcrumbParentLabel)}
              </Link>
            ) : (
              <span className={segmentClass}>
                {breadcrumbText(breadcrumbParentLabel)}
              </span>
            )}
          </SimpleTooltip>
          {breadcrumbPageLabel ? (
            <span
              aria-hidden="true"
              className={cn(
                'select-none text-muted-foreground',
                YIELDS_TO_TITLE_CLASS,
              )}
            >
              /
            </span>
          ) : null}
        </>
      ) : null}

      {breadcrumbPageLabel ? (
        <SimpleTooltip
          label={breadcrumbPageLabel}
          position="bottom"
          contentClassName="max-w-xs break-words"
        >
          <span
            aria-current="page"
            className={cn(
              'max-w-truncate-lg truncate font-semibold text-foreground',
              YIELDS_TO_TITLE_CLASS,
            )}
          >
            {breadcrumbText(breadcrumbPageLabel)}
          </span>
        </SimpleTooltip>
      ) : null}
    </nav>
  );
}
