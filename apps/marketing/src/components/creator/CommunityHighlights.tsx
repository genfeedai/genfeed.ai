import { brandAvatarSrc } from '@data/brand-avatar';
import {
  postMediaRenditionPath,
  postMediaSrcSet,
  postMediaVideoPath,
} from '@data/post-media-rendition';
import {
  creatorPostPath,
  creatorProfilePath,
} from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers';
import {
  getPostMedia,
  postTitle,
  toPlainPostText,
} from '@genfeedai/helpers/content/public-post.helper';
import type {
  CommunityPost,
  CommunityPostsProps,
} from '@props/content/creator.props';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { focusRingClassName } from '@ui/primitives/focus-ring';
import { Heading } from '@ui/typography/heading';
import { Play } from 'lucide-react';
import Link from 'next/link';
import CreatorPostMetrics from './CreatorPostMetrics';
import { CreatorTileVideo, CreatorTileVideoHover } from './CreatorTileVideo';
import { CAPTION_CLASS, MARK_CLASS } from './creator-tile.styles';

interface HighlightTileProps extends CommunityPost {
  isLead: boolean;
  /** Takes half the row, and the full width of a phone. */
  isWide: boolean;
}

function HighlightTile({
  brand,
  handle,
  isLead,
  isWide,
  post,
}: HighlightTileProps): React.ReactElement | null {
  const media = getPostMedia(post.ingredients)[0];
  if (!media) {
    return null;
  }
  const title = postTitle(post.label, toPlainPostText(post.description));
  const name = brand.label?.trim() || `@${handle}`;
  const Frame = media.kind === 'video' ? CreatorTileVideoHover : 'div';

  return (
    <li
      className={cn(
        'group relative min-h-0 overflow-hidden rounded-lg bg-card outline-media',
        'aspect-[4/5] md:aspect-auto',
        isWide && 'col-span-2',
        isLead && 'sm:aspect-video',
      )}
    >
      <Frame className="absolute inset-0">
        {media.kind === 'video' ? (
          <CreatorTileVideo
            isFilled
            src={`${postMediaVideoPath(handle, post.id, media.id)}#t=0.1`}
          />
        ) : (
          // biome-ignore lint/performance/noImgElement: next/image is off site-wide (no per-image billing); the rendition route resizes instead.
          <img
            alt=""
            className="absolute inset-0 size-full object-cover object-[50%_25%] transition-transform duration-500 group-hover:scale-105"
            sizes={
              isWide
                ? '(min-width: 768px) 50vw, 100vw'
                : '(min-width: 768px) 25vw, 50vw'
            }
            src={postMediaRenditionPath(handle, post.id, media.id, 640)}
            srcSet={postMediaSrcSet(handle, post.id, media.id)}
          />
        )}
        <Link
          aria-label={`${title}, by ${name}`}
          className={`absolute inset-0 z-[1] rounded-lg ${focusRingClassName}`}
          href={creatorPostPath(handle, post.id)}
        />
        {media.kind === 'video' ? (
          <span
            className={`absolute right-3 top-3 inline-flex size-7 items-center justify-center rounded-full ${MARK_CLASS}`}
          >
            <Play aria-hidden="true" className="size-3.5 fill-current" />
          </span>
        ) : null}
        <div
          className={`pointer-events-none absolute inset-x-0 bottom-0 z-[2] flex flex-col gap-2 p-3 pt-16 sm:p-4 sm:pt-20 ${CAPTION_CLASS}`}
        >
          <h3
            className={cn(
              'line-clamp-2 font-semibold leading-snug',
              isLead ? 'text-lg sm:text-2xl' : 'text-sm sm:text-base',
            )}
          >
            {title}
          </h3>
          <div className="flex items-center gap-3 text-xs sm:text-sm">
            <Link
              className="pointer-events-auto inline-flex min-w-0 items-center gap-2 hover:underline"
              href={creatorProfilePath(handle)}
            >
              <BrandAvatar
                alt=""
                name={name}
                size="sm"
                src={brandAvatarSrc(brand)}
              />
              <span className="truncate">@{handle}</span>
            </Link>
            {/* A tall tile has room for the name only, until the page is wide. */}
            <span className={isLead ? undefined : 'hidden xl:inline'}>
              <CreatorPostMetrics post={post} />
            </span>
          </div>
        </div>
      </Frame>
    </li>
  );
}

/**
 * The work that leads the community page: one large post, two beside it. The
 * two are tall, because most clips are 9:16 and a wide tile cuts off heads.
 */
export default function CommunityHighlights({
  posts,
}: CommunityPostsProps): React.ReactElement | null {
  if (posts.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="community-highlights">
      <Heading as="h2" className="sr-only" id="community-highlights">
        Highlights
      </Heading>
      <ul
        className={cn(
          'grid grid-cols-2 gap-2 sm:gap-3 md:h-96 lg:h-[28rem] xl:h-[34rem]',
          posts.length > 1 && 'md:grid-cols-4',
        )}
      >
        {posts.map((item, index) => (
          <HighlightTile
            {...item}
            isLead={index === 0}
            isWide={index === 0 || posts.length === 2}
            key={item.post.id}
          />
        ))}
      </ul>
    </section>
  );
}
