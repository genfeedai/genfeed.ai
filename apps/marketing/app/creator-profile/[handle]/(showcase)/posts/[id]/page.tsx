import { postMediaRenditionPath } from '@data/post-media-rendition';
import { creatorPostPath } from '@genfeedai/contracts/constants';
import {
  getPostMedia,
  postTitle,
  toPlainPostText,
} from '@genfeedai/helpers/content/public-post.helper';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import type { CreatorPostRouteProps } from '@props/content/creator.props';
import { EnvironmentService } from '@services/core/environment.service';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getPublicReferralCode } from '../../creator-loader';
import PostDetail from './post-detail';
import { getCreatorPost } from './post-loader';
import RelatedPosts from './related-posts';

export const revalidate = 300;
export const dynamicParams = true;

/** Renders on first request, then caches (see the profile page). */
export function generateStaticParams(): { handle: string; id: string }[] {
  return [];
}

export async function generateMetadata({
  params,
}: CreatorPostRouteProps): Promise<Metadata> {
  const { handle, id } = await params;
  const result = await getCreatorPost(handle, id);

  if (!result) {
    return {
      robots: { follow: false, index: false },
      title: `Post not found | ${metadata.name}`,
    };
  }

  const text = toPlainPostText(result.post.description);
  const title = postTitle(result.post.label, text);
  const description = text.slice(0, 200) || title;
  const url = `${EnvironmentService.apps.website}${creatorPostPath(result.handle, result.post.id)}`;
  const media = getPostMedia(result.post.ingredients);
  const first = media[0];
  const poster =
    first?.kind === 'video'
      ? result.post.ingredients?.find((item) => item.id === first.id)
          ?.thumbnailUrl
      : undefined;
  const picture = media.find((item) => item.kind === 'image');
  const image =
    poster ||
    (picture &&
      `${EnvironmentService.apps.website}${postMediaRenditionPath(result.handle, result.post.id, picture.id, 1280)}`) ||
    result.brand.bannerUrl ||
    metadata.cards.default;

  return {
    alternates: { canonical: url },
    description,
    openGraph: {
      description,
      images: [{ alt: title, url: image }],
      siteName: metadata.name,
      title,
      type: 'article',
      publishedTime: result.post.publishedAt,
      url,
    },
    title: `${title} | @${result.handle}`,
    twitter: {
      card: 'summary_large_image',
      description,
      images: [image],
      title,
    },
  };
}

export default async function CreatorPostPage({
  params,
}: CreatorPostRouteProps) {
  const { handle: requestedHandle, id } = await params;
  const result = await getCreatorPost(requestedHandle, id);

  if (!result) {
    notFound();
  }

  const { brand, handle, post } = result;
  const referralCode = await getPublicReferralCode(brand.id);

  return (
    <>
      <PostDetail
        brand={brand}
        handle={handle}
        post={post}
        referralCode={referralCode}
      />
      <RelatedPosts brandId={brand.id} handle={handle} postId={post.id} />
    </>
  );
}
