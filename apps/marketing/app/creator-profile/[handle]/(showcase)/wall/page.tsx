import type { CreatorProfileRouteProps } from '@props/content/creator.props';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { resolveCreatorPage } from '../creator-loader';
import { buildCreatorMetadata } from '../creator-metadata';
import { CreatorProfile } from '../creator-view';

// A narrowed view of the profile wall. `/@handle?type=articles` is rewritten
// here (see `creator-routes.ts`) so the bare profile can stay in the route
// cache while this page reads the query on each request. Reached with no query
// it is not a page: the profile itself is at `/@handle`.
function isNarrowed({
  page,
  platform,
  type,
}: Awaited<CreatorProfileRouteProps['searchParams']>): boolean {
  return page !== undefined || platform !== undefined || type !== undefined;
}

export async function generateMetadata({
  params,
  searchParams,
}: CreatorProfileRouteProps): Promise<Metadata> {
  const [{ handle }, { page, platform, type }] = await Promise.all([
    params,
    searchParams,
  ]);
  return await buildCreatorMetadata(handle, { page, platform, type });
}

export default async function CreatorProfilePage({
  params,
  searchParams,
}: CreatorProfileRouteProps) {
  const [{ handle }, { page, platform, type }] = await Promise.all([
    params,
    searchParams,
  ]);
  if (!isNarrowed({ page, platform, type })) {
    notFound();
  }
  return (
    <CreatorProfile
      handle={handle}
      page={resolveCreatorPage(page)}
      platform={platform}
      type={type}
    />
  );
}
