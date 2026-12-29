'use client';

import {
  ButtonVariant,
  IngredientLineageDirection,
} from '@genfeedai/contracts';
import { createLibraryAssetRoute } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useAuthorizedMediaPreview } from '@genfeedai/hooks/media/use-authorized-media-preview';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { canOptimizeImageSource } from '@genfeedai/utils/media/image-optimization.util';
import {
  getIngredientPreviewUrl,
  isRasterPreviewUrl,
} from '@genfeedai/utils/media/ingredient-preview.util';
import { isVideoIngredient } from '@genfeedai/utils/media/ingredient-type.util';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Button } from '@ui/primitives/button';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { Text } from '@ui/typography/text';
import { Film, ImageOff } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import IngredientOriginBadge from '@/components/ingredients/ingredient-origin-badge';
import LibraryAssetTypeBadge from '@/components/ingredients/library-asset-type-badge';
import type {
  IngredientLineageItemProps,
  IngredientLineageStripProps,
} from '@/props/content/ingredient.props';
import { useIngredientLineage } from './use-ingredient-lineage';

const SECTION_LABEL_KEYS: Record<
  IngredientLineageDirection,
  'madeFrom' | 'usedIn'
> = {
  [IngredientLineageDirection.MADE_FROM]: 'madeFrom',
  [IngredientLineageDirection.USED_IN]: 'usedIn',
};

/** How many earlier videos a version's origin leads back through. */
const MAX_CHAIN_DEPTH = 3;

export function IngredientLineageItem({
  ingredient,
}: IngredientLineageItemProps) {
  const translate = useTranslations('pages.library.inspector');
  const { href } = useOrgUrl();
  const isTrashed = ingredient.isDeleted === true;
  const grant = useAuthorizedMediaPreview(isTrashed ? null : ingredient);
  const isVideo = !isTrashed && isVideoIngredient(ingredient);
  // A video has no stored poster, and the model's stock thumbnail is a generic
  // placeholder, so its first frame is the preview.
  const videoUrl = isVideo
    ? (grant ? grant.url : ingredient.ingredientUrl) || undefined
    : undefined;
  const previewUrl =
    isTrashed || isVideo
      ? undefined
      : grant
        ? isRasterPreviewUrl(grant.url)
          ? grant.url
          : undefined
        : getIngredientPreviewUrl(ingredient);
  const label = isTrashed
    ? translate('deletedReference')
    : ingredient.metadataLabel || translate('untitled');

  const content = (
    <>
      <div className="relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-md bg-foreground/5">
        {videoUrl ? (
          <VideoPlayer
            ariaLabel={label}
            className="size-full"
            config={{
              controls: false,
              loop: false,
              muted: true,
              playsInline: true,
              preload: 'metadata',
            }}
            mediaClassName="object-cover"
            mediaProps={{ tabIndex: -1 }}
            src={`${videoUrl.split('#')[0]}#t=0.001`}
          />
        ) : previewUrl ? (
          <Image
            alt={label}
            className="object-cover outline-media"
            fill
            sizes="96px"
            src={previewUrl}
            unoptimized={!canOptimizeImageSource(previewUrl)}
          />
        ) : isVideo ? (
          <Film aria-hidden="true" className="size-5 text-muted-foreground" />
        ) : (
          <ImageOff
            aria-hidden="true"
            className="size-5 text-muted-foreground"
          />
        )}
      </div>
      <SimpleTooltip label={label}>
        <span
          className={cn(
            'truncate text-xs',
            isTrashed ? 'italic text-muted-foreground' : 'text-foreground/80',
          )}
        >
          {label}
        </span>
      </SimpleTooltip>
      <div className="flex flex-wrap items-center gap-1">
        {isTrashed ? null : (
          <LibraryAssetTypeBadge category={ingredient.category} />
        )}
        <IngredientOriginBadge origin={ingredient.origin} />
      </div>
    </>
  );

  return (
    <li className="w-24 shrink-0">
      {isTrashed ? (
        <div className="flex flex-col gap-1.5">{content}</div>
      ) : (
        <Link
          className="flex flex-col gap-1.5 rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          href={href(
            createLibraryAssetRoute(ingredient.category, ingredient.id),
          )}
        >
          {content}
        </Link>
      )}
    </li>
  );
}

/**
 * One strip of an asset's lineage: the references it was made from, or the
 * outputs that used it. It renders nothing when there is nothing to show, so an
 * upload with no outputs yet does not carry two empty headings.
 *
 * A video made from another video shows that one's origin below, so a version
 * of a version still leads back to the original.
 */
export default function IngredientLineageStrip({
  chainDepth = 0,
  className,
  direction,
  ingredientId,
}: IngredientLineageStripProps) {
  const translate = useTranslations('pages.library.inspector');
  const { hasError, hasNext, hiddenCount, isLoading, items, loadMore } =
    useIngredientLineage(ingredientId, direction);

  const parentVideo =
    direction === IngredientLineageDirection.MADE_FROM &&
    chainDepth < MAX_CHAIN_DEPTH
      ? items.find((item) => !item.isDeleted && isVideoIngredient(item))
      : undefined;
  const title = translate(
    chainDepth > 0 ? 'originallyFrom' : SECTION_LABEL_KEYS[direction],
  );

  if (!hasError && !isLoading && items.length === 0 && hiddenCount === 0) {
    return null;
  }

  if (isLoading && items.length === 0) {
    return null;
  }

  return (
    <section
      aria-label={title}
      className={cn('flex min-w-0 flex-col gap-2', className)}
    >
      <Text as="h4" variant="eyebrow">
        {title}
      </Text>

      {hasError && items.length === 0 ? (
        <p className="text-xs text-muted-foreground" role="alert">
          {translate('lineageError')}
        </p>
      ) : (
        <ul className="flex min-w-0 gap-2 overflow-x-auto pb-1 scrollbar-thin">
          {items.map((item) => (
            <IngredientLineageItem ingredient={item} key={item.id} />
          ))}
        </ul>
      )}

      {hiddenCount > 0 ? (
        <p className="text-xs text-muted-foreground">
          {translate('hiddenCount', { count: hiddenCount })}
        </p>
      ) : null}

      {hasNext ? (
        <Button
          className="w-fit"
          isLoading={isLoading}
          onClick={loadMore}
          type="button"
          variant={ButtonVariant.GHOST}
        >
          {translate('showMore')}
        </Button>
      ) : null}

      {parentVideo ? (
        <IngredientLineageStrip
          chainDepth={chainDepth + 1}
          direction={direction}
          ingredientId={parentVideo.id}
        />
      ) : null}
    </section>
  );
}
