'use client';

import { useSidebarNavigation } from '@genfeedai/contexts/ui/sidebar-navigation-context';
import { useCrumbHref } from '@genfeedai/hooks/navigation/use-crumb-href';
import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';

/**
 * The way back from a detail page on phones, where the top bar has no room for
 * its breadcrumb. It names the same parent page as the breadcrumb and shows
 * only below `md`, so a page needs no Back button of its own at any width.
 */
export default function ParentPageLink() {
  const { breadcrumbParentHref, breadcrumbParentLabel } =
    useSidebarNavigation();

  const getCrumbHref = useCrumbHref();

  if (!breadcrumbParentHref || !breadcrumbParentLabel) {
    return null;
  }

  return (
    <Link
      className="-ml-1 inline-flex min-h-8 max-w-full items-center gap-1 rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring md:hidden"
      data-testid="parent-page-link"
      href={getCrumbHref(breadcrumbParentHref)}
    >
      <ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
      <span className="truncate">{breadcrumbParentLabel}</span>
    </Link>
  );
}
