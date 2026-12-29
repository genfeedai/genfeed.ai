import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { canOptimizeImageSource } from '@genfeedai/utils/media/image-optimization.util';
import Image from 'next/image';
import type {
  AppCatalogThumbnailProps,
  PluginThumbnailSize,
} from '@/props/apps/organization-apps-page.props';
import { APP_CATALOG } from './app-catalog';

const SIZE_CLASSES: Record<PluginThumbnailSize, string> = {
  card: 'aspect-video w-full rounded-t-card',
  preview: 'aspect-video w-full rounded-t-card',
};

/** The cover art of an app or organization module. */
export default function AppCatalogThumbnail({
  appId,
  label,
  size,
}: AppCatalogThumbnailProps) {
  const { thumbnailSrc } = APP_CATALOG[appId];

  return (
    <div
      className={cn(
        'relative shrink-0 overflow-hidden bg-muted',
        SIZE_CLASSES[size],
      )}
      data-testid={`apps-thumbnail-${appId}`}
    >
      <Image
        alt={label}
        className={cn(
          size === 'preview' ? 'object-contain' : 'object-cover',
          'object-center outline-media',
        )}
        fill
        loading="lazy"
        sizes={
          size === 'preview'
            ? '(min-width: 1024px) 70vw, 95vw'
            : '(min-width: 1024px) 24rem, 85vw'
        }
        src={thumbnailSrc}
        unoptimized={!canOptimizeImageSource(thumbnailSrc)}
      />
    </div>
  );
}
