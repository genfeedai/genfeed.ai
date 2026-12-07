import type { CreatorProfileRouteProps } from '@props/content/creator.props';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { resolveCreatorPage } from '../creator-loader';
import { buildCreatorMetadata } from '../creator-metadata';
import { CreatorProfile } from '../creator-view';

// A narrowed view of the profile wall. `/@handle?type=images` is rewritten
// here (see `creator-routes.ts`) so the bare profile can stay in the route
// cache while this page reads the query on each request. Reached with no query
// it is not a page: the profile itself is at `/@handle`.
function isNarrowed({
  page,
  type,
}: Awaited<CreatorProfileRouteProps['searchParams']>): boolean {
  return page !== undefined || type !== undefined;
}

export async function generateMetadata({
  params,
  searchParams,
}: CreatorProfileRouteProps): Promise<Metadata> {
  const [{ handle }, { page, type }] = await Promise.all([
    params,
    searchParams,
  ]);
  return await buildCreatorMetadata(handle, { page, type });
}

export default async function CreatorProfilePage({
  params,
  searchParams,
}: CreatorProfileRouteProps) {
  const [{ handle }, { page, type }] = await Promise.all([
    params,
    searchParams,
  ]);
  if (!isNarrowed({ page, type })) {
    notFound();
  }
  return (
    <CreatorProfile
      handle={handle}
      page={resolveCreatorPage(page)}
      type={type}
    />
  );
}
