import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import Image from 'next/image';
import { isReviewInboxVideoUrl } from './review-inbox.helpers';

/**
 * The picture or clip of a piece, whole. The URL can come from whoever made
 * the request, so the image skips the optimizer's host list.
 */
export default function ReviewMedia({
  label,
  mediaUrl,
}: {
  label: string;
  mediaUrl: string;
}) {
  return isReviewInboxVideoUrl(mediaUrl) ? (
    <VideoPlayer
      ariaLabel={label}
      className="max-h-[70dvh] w-full rounded-lg"
      src={mediaUrl}
    />
  ) : (
    <Image
      alt={label}
      className="h-auto max-h-[70dvh] w-full rounded-lg object-contain outline-media"
      height={900}
      src={mediaUrl}
      unoptimized
      width={1600}
    />
  );
}
