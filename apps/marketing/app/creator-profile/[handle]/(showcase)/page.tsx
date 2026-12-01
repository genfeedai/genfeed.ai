import type { CreatorProfileRouteProps } from '@props/content/creator.props';
import type { Metadata } from 'next';
import { resolveCreatorPage } from './creator-loader';
import { buildCreatorMetadata } from './creator-metadata';
import { CreatorProfile } from './creator-view';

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
  return (
    <CreatorProfile
      handle={handle}
      page={resolveCreatorPage(page)}
      platform={platform}
      type={type}
    />
  );
}
