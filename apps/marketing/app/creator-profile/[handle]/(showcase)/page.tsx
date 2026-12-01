import type { CreatorRouteProps } from '@props/content/creator.props';
import type { Metadata } from 'next';
import { buildCreatorMetadata } from './creator-metadata';
import { CreatorProfile } from './creator-view';

// A profile build makes several API calls and crawlers walk the profile index,
// so the wall's first page is rendered once per window and served from the
// route cache. A narrowed view (?type=, ?platform=, ?page=) reads the query
// and is rewritten to `./wall`, which stays dynamic.
export const revalidate = 300;

export async function generateMetadata({
  params,
}: CreatorRouteProps): Promise<Metadata> {
  const { handle } = await params;
  return await buildCreatorMetadata(handle, {});
}

export default async function CreatorProfilePage({
  params,
}: CreatorRouteProps) {
  const { handle } = await params;
  return <CreatorProfile handle={handle} page={1} />;
}
