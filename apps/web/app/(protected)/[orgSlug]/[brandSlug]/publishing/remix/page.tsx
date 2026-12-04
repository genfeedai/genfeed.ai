import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import type { PostsRemixPageProps } from '@/features/posts/props/posts-remix-page.props';
import PostsRemixRedirect from './posts-remix-redirect';

export const generateMetadata = createPageMetadata('Remix');

export default function PostsRemixPage({ params }: PostsRemixPageProps) {
  return (
    <Suspense fallback={null}>
      <PostsRemixRedirect params={params} />
    </Suspense>
  );
}
