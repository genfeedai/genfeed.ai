import type {
  IImage,
  IMetadata,
  MediaDeliveryGrant,
} from '@genfeedai/contracts/interfaces';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import { isRasterPreviewUrl } from '@genfeedai/utils/media/ingredient-preview.util';
import type React from 'react';

export function getAspectRatioStyle(
  isSquare: boolean,
  metadata: Pick<IMetadata, 'height' | 'width'> | undefined,
): React.CSSProperties | undefined {
  if (isSquare || !metadata?.width || !metadata?.height) {
    return undefined;
  }
  return { aspectRatio: `${metadata.width} / ${metadata.height}` };
}

export function resolveMasonryImageUrls(
  image: Pick<IImage, 'ingredientUrl' | 'thumbnailUrl'>,
  mediaPreview: MediaDeliveryGrant | null,
): { fullImageUrl: string; thumbnailImageUrl: string } {
  const fullImageUrl = mediaPreview
    ? (mediaPreview.url ?? '')
    : (image.ingredientUrl ?? '');

  const rawThumbnailUrl = mediaPreview
    ? (mediaPreview.thumbnailUrl ??
      (mediaPreview.state === 'READY' && mediaPreview.url
        ? image.thumbnailUrl
        : undefined))
    : image.thumbnailUrl;

  const thumbnailImageUrl =
    isRasterPreviewUrl(rawThumbnailUrl) && rawThumbnailUrl !== fullImageUrl
      ? rawThumbnailUrl
      : '';

  return { fullImageUrl, thumbnailImageUrl };
}

export function getImageSrc(
  ingredientUrl: string | undefined,
  hasError: boolean,
): string {
  const isInvalidUrl = hasError || !ingredientUrl || ingredientUrl === '';
  if (isInvalidUrl) {
    return `${EnvironmentService.assetsEndpoint}/placeholders/portrait.jpg`;
  }
  return ingredientUrl;
}
