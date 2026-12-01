'use client';

import { PageScope } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import { Tag } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import type { ITagsLayoutProps } from '@/features/admin/props/tags.props';

export default function TagsLayout({
  children,
  scope,
  filters,
  search: searchNode,
  primaryAction,
  onRefresh,
  isRefreshing,
}: ITagsLayoutProps) {
  const searchParams = useSearchParams();
  const search = searchParams?.toString() ?? '';
  const activeFilter = searchParams?.get('filter') ?? 'all';
  // The category is a filter (`?filter=default`), like every other filter.
  const filterHref = (filter: string) => {
    const params = new URLSearchParams(search);
    params.delete('page');
    if (filter === 'all') {
      params.delete('filter');
    } else {
      params.set('filter', filter);
    }
    const query = params.toString();
    return query
      ? `${APP_ROUTES.ADMIN.CONTENT.TAGS}?${query}`
      : APP_ROUTES.ADMIN.CONTENT.TAGS;
  };
  // Both customer and admin views navigate the same tag categories.
  const tabs =
    scope === PageScope.ORGANIZATION || scope === PageScope.SUPERADMIN
      ? [
          { href: filterHref('all'), label: 'All' },
          {
            href: filterHref('default'),
            label: 'Default',
          },
          {
            href: filterHref('organization'),
            label: 'Organization',
          },
          {
            href: filterHref('account'),
            label: 'Account',
          },
        ]
      : undefined;

  return (
    <AdminPageShell
      title="Tags"
      icon={Tag}
      search={searchNode}
      tabs={
        tabs
          ? {
              activeTab: filterHref(
                ['default', 'organization', 'account'].includes(activeFilter)
                  ? activeFilter
                  : 'all',
              ),
              fullWidth: false,
              tabs,
            }
          : undefined
      }
      filters={filters}
      onRefresh={onRefresh}
      isRefreshing={isRefreshing}
      primaryAction={primaryAction}
    >
      {children}
    </AdminPageShell>
  );
}
