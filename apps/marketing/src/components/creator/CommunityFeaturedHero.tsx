'use client';

import { modelCatalogHref } from '@data/model-credits';
import {
  buildRecreateHref,
  buildRecreatePrompt,
  mediaModelKey,
  publicMediaUrl,
} from '@data/public-media';
import { hydrateImage, hydrateVideo } from '@data/public-media-transport';
import { trackRecreation } from '@data/public-views';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import {
  creatorProfilePath,
  creatorProfileTypePath,
} from '@genfeedai/contracts/constants';
import type { IImage, IVideo } from '@genfeedai/contracts/interfaces';
import type { Image } from '@models/ingredients/image.model';
import type { Video } from '@models/ingredients/video.model';
import type { CommunityFeaturedHeroProps } from '@props/content/creator.props';
import Card from '@ui/card/Card';
import {
  LazyMasonryImage,
  LazyMasonryVideo,
} from '@ui/lazy/masonry/LazyMasonry';
import { Button } from '@ui/primitives/button';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { useGalleryViews } from '@web-hooks/ui/use-gallery-views';
import { Play, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';

/**
 * The image or video an operator featured at the top of the community page,
 * with who made it, the model behind it, and two ways in: watch more from the
 * creator on their profile, or recreate it in Genfeed with the same model.
 */
export default function CommunityFeaturedHero({
  featured,
  modelCredits = {},
}: CommunityFeaturedHeroProps): React.ReactElement {
  const { handle, kind } = featured;
  // The server hands over plain data; the tile and the link read the model.
  const media = useMemo(
    () =>
      kind === 'video'
        ? hydrateVideo(featured.media as IVideo)
        : hydrateImage(featured.media as IImage),
    [featured.media, kind],
  );
  const modelKey = mediaModelKey(media);
  const modelLabel = modelKey ? modelCredits[modelKey] : undefined;
  const isVideo = kind === 'video';
  // The featured item counts a view like any gallery card.
  const { observe } = useGalleryViews();

  return (
    <Card
      aria-labelledby="community-featured"
      as="section"
      bodyClassName="md:grid md:grid-cols-2 md:items-center"
      gap={CardGap.LG}
      padding={CardPadding.LG}
      variant={CardVariant.BORDERED}
    >
      <div className="min-w-0" data-gallery-id={media.id} ref={observe}>
        {isVideo ? (
          <LazyMasonryVideo
            video={media as Video}
            isActionsEnabled={false}
            isPublicGallery={true}
            isPublicProfile={true}
          />
        ) : (
          <LazyMasonryImage
            image={media as Image}
            isActionsEnabled={false}
            isPublicGallery={true}
            isPublicProfile={true}
          />
        )}
      </div>
      <div className="space-y-4">
        <Text as="p" size="sm" variant="eyebrow" color="gray-800">
          Featured {kind}
        </Text>
        <Heading
          as="h2"
          className="tracking-tight"
          id="community-featured"
          size="2xl"
        >
          Made by{' '}
          <Link
            className="hover:text-primary"
            href={creatorProfilePath(handle)}
          >
            @{handle}
          </Link>
        </Heading>
        {modelKey && modelLabel ? (
          <Text as="p" color="muted" size="sm">
            Generated with{' '}
            <Link
              className="font-medium text-foreground hover:text-primary"
              href={modelCatalogHref(modelKey)}
            >
              {modelLabel}
            </Link>
          </Text>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Button
            asChild
            size={ButtonSize.PUBLIC}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            <Link
              href={creatorProfileTypePath(
                handle,
                isVideo ? 'videos' : 'images',
              )}
            >
              {isVideo ? <Play aria-hidden="true" className="size-4" /> : null}
              {isVideo ? 'Watch' : 'View'}
            </Link>
          </Button>
          <Button asChild size={ButtonSize.PUBLIC} withWrapper={false}>
            <a
              href={buildRecreateHref(
                buildRecreatePrompt(kind, {
                  isFeatured: true,
                  modelLabel,
                  url: publicMediaUrl(media),
                }),
              )}
              onClick={() => trackRecreation(media.id)}
            >
              <Sparkles aria-hidden="true" className="size-4" />
              Recreate in Genfeed
            </a>
          </Button>
        </div>
      </div>
    </Card>
  );
}
