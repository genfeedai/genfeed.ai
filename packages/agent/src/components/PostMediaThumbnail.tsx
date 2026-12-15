import { IngredientCategory } from '@genfeedai/contracts';
import type {
  AgentWhatWorkedItem,
  IIngredient,
} from '@genfeedai/contracts/interfaces';
import { Metadata } from '@genfeedai/models/content/metadata.model';
import { Image as IngredientImage } from '@genfeedai/models/ingredients/image.model';
import { Video } from '@genfeedai/models/ingredients/video.model';
import { LightboxThumbnail } from '@ui/layouts/lightbox/LightboxMedia';
import { Film, Image as ImageIcon } from 'lucide-react';
import { type ReactElement, useMemo } from 'react';

interface PostMediaThumbnailProps {
  label: string;
  media?: AgentWhatWorkedItem['media'];
}

const THUMB_CLASS =
  'relative flex h-24 w-[3.375rem] shrink-0 items-center justify-center overflow-hidden rounded-md border border-border/60 bg-muted';

/**
 * The ingredient behind a post's thumbnail. It starts from a pending preview
 * grant, so the shared thumbnail asks the API for a short-lived one scoped to
 * the viewer's organization before it shows anything.
 */
function toThumbnailIngredient(
  media: NonNullable<AgentWhatWorkedItem['media']>,
  label: string,
): IIngredient {
  const isVideo = media.kind === 'video';
  const ingredient = {
    category: isVideo ? IngredientCategory.VIDEO : IngredientCategory.IMAGE,
    id: media.ingredientId,
    mediaDelivery: {
      expiresAt: null,
      id: media.ingredientId,
      purpose: 'preview' as const,
      state: 'PENDING' as const,
      url: null,
    },
    metadata: new Metadata({ height: 16, label, width: 9 }),
  };
  return isVideo ? new Video(ingredient) : new IngredientImage(ingredient);
}

/** A finished post's image or first frame, or an icon when it has no media here. */
export function PostMediaThumbnail({
  label,
  media,
}: PostMediaThumbnailProps): ReactElement {
  const ingredient = useMemo(
    () => (media ? toThumbnailIngredient(media, label) : undefined),
    [media, label],
  );
  if (ingredient && media) {
    return (
      <span aria-hidden="true" className={THUMB_CLASS}>
        <span className="absolute inset-0">
          <LightboxThumbnail
            isVideo={media.kind === 'video'}
            item={ingredient}
          />
        </span>
      </span>
    );
  }
  const Icon = media?.kind === 'image' ? ImageIcon : Film;
  return (
    <span aria-hidden="true" className={THUMB_CLASS}>
      <Icon className="size-4 text-muted-foreground" />
    </span>
  );
}
