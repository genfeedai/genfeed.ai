import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { redirect } from 'next/navigation';
import type { PostsRemixPageProps } from '@/features/posts/props/posts-remix-page.props';

export default async function PostsRemixRedirect({
  params,
}: Pick<PostsRemixPageProps, 'params'>) {
  const { brandSlug, orgSlug } = await params;
  return redirect(`/${orgSlug}/${brandSlug}${APP_ROUTES.STUDIO.PLAYGROUND}`);
}
