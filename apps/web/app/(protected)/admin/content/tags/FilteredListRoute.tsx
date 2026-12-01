'use client';

import TagsPage from '@app/(protected)/admin/content/tags/tags-page';
import { PageScope } from '@genfeedai/contracts';
import { useSearchParams } from 'next/navigation';
import type { ITagsPageProps } from '@/features/admin/props/tags.props';

const TAG_FILTERS: readonly ITagsPageProps['filter'][] = [
  'all',
  'default',
  'organization',
  'account',
];

function readTagFilter(value: string | null): ITagsPageProps['filter'] {
  return TAG_FILTERS.find((filter) => filter === value) ?? 'all';
}

/** The tag category is a filter: `/admin/content/tags?filter=account`. */
export default function FilteredListRoute() {
  const filter = readTagFilter(useSearchParams().get('filter'));
  return <TagsPage filter={filter} scope={PageScope.SUPERADMIN} />;
}
