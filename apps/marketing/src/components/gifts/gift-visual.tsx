import { type GiftSlug, giftTheme } from '@data/gift-palette';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import { giftMedallion } from '@web-components/og/gift-art';
import Image from 'next/image';

/** Content names its files by full CDN address or by their `/assets` path. */
export const giftMedia = (file: string) =>
  file.startsWith('/') ? cdnAsset(file) : file;

export interface GiftPictureProps {
  alt?: string;
  className?: string;
  isPriority?: boolean;
  sizes: string;
  src: string;
}

/** A content image that fills its frame. */
export function GiftPicture({
  alt = '',
  className,
  isPriority,
  sizes,
  src,
}: GiftPictureProps) {
  return (
    <Image
      alt={alt}
      className={cn('object-cover', className)}
      fill
      priority={isPriority}
      sizes={sizes}
      src={giftMedia(src)}
    />
  );
}

export interface GiftMedallionProps {
  className?: string;
  slug: GiftSlug;
  subject?: string;
}

/** The event's own illustration on its glow, for a frame without a picture. */
export function GiftMedallion({
  className,
  slug,
  subject,
}: GiftMedallionProps) {
  return (
    <div
      className={cn(
        'flex size-full items-center justify-center bg-card bg-[radial-gradient(closest-side,var(--gift-halo),transparent)] p-4',
        className,
      )}
      style={giftTheme(slug)}
    >
      <Image
        alt=""
        className="size-full object-contain"
        height={520}
        src={`data:image/svg+xml,${encodeURIComponent(giftMedallion(slug, subject))}`}
        unoptimized
        width={520}
      />
    </div>
  );
}
