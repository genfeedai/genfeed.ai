'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { getPlatformPlayerUrl } from '@genfeedai/helpers/media/social-media-source.helper';
import {
  formatCompactNumber,
  formatOutlierMultiple,
} from '@helpers/formatting/format/format.helper';
import { Button } from '@ui/primitives/button';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionRow,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Text } from '@ui/typography/text';
import { ExternalLink, Repeat2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import SocialMediaPlayer from '@/components/analytics/trends/social-media-player';
import type { OutlierPostPlayerProps } from '@/features/trends/props/trends-outliers.props';
import { getSafeExternalUrl } from '@/features/trends/shared/safe-external-url';

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

/** What the video shows, kept apart from the model's guess about why it works. */
function OutlierBreakdown({
  breakdown,
}: Pick<OutlierPostPlayerProps['post'], 'breakdown'>) {
  const translate = useTranslations('pages.discoveryTrends.outliers.formats');
  if (!breakdown) {
    return null;
  }
  if (breakdown.status === 'not_analysed' || !breakdown.seen) {
    return (
      <InlineMessage role="none" tone="muted">
        {translate('notAnalysedDetail')}
      </InlineMessage>
    );
  }
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Text as="h3" size="sm" weight="semibold">
          {translate('seen')}
        </Text>
        <DefinitionList variant="properties">
          <DefinitionRow>
            <DefinitionTerm>{translate('format')}</DefinitionTerm>
            <DefinitionDetail>
              {translate(`types.${breakdown.format ?? 'other'}.name`)}
            </DefinitionDetail>
          </DefinitionRow>
          <DefinitionRow>
            <DefinitionTerm>{translate('opening')}</DefinitionTerm>
            <DefinitionDetail>{breakdown.seen.opening}</DefinitionDetail>
          </DefinitionRow>
          {breakdown.seen.structure.map((part) => (
            <DefinitionRow key={part.startSeconds}>
              <DefinitionTerm className="tabular-nums">
                {clock(part.startSeconds)}–{clock(part.endSeconds)}
              </DefinitionTerm>
              <DefinitionDetail>{part.what}</DefinitionDetail>
            </DefinitionRow>
          ))}
          <DefinitionRow>
            <DefinitionTerm>{translate('pacing')}</DefinitionTerm>
            <DefinitionDetail>{breakdown.seen.pacing}</DefinitionDetail>
          </DefinitionRow>
        </DefinitionList>
      </div>
      {breakdown.guess && (
        <div className="space-y-2">
          <Text as="h3" size="sm" weight="semibold">
            {translate('guess')}
          </Text>
          <Text as="p" size="sm">
            {breakdown.guess.whyItWorks}
          </Text>
          <Text as="p" color="muted" size="xs">
            {translate('guessNote')}
          </Text>
        </div>
      )}
    </div>
  );
}

/**
 * The post plays in its platform's own player, with the platform's branding
 * and the creator's name. A post with no such player, an X post for example,
 * shows the start of its text and its creator instead of an empty frame.
 * Genfeed keeps the link and the numbers, never a copy of the video.
 */
export default function OutlierPostPlayer({
  isRemixAvailable,
  onRemix,
  post,
}: OutlierPostPlayerProps) {
  const translate = useTranslations('pages.discoveryTrends.outliers');
  const format = useFormatter();
  const hasPlatformPlayer = getPlatformPlayerUrl(post.url) !== null;
  const originalUrl = getSafeExternalUrl(post.url);
  const title =
    post.captionExcerpt ||
    translate('postBy', {
      handle: post.creator.handle,
    });

  return (
    <div className="flex flex-wrap items-start gap-4">
      {hasPlatformPlayer ? (
        <SocialMediaPlayer
          className="w-72 max-w-full shrink-0"
          contentType="video"
          isPortrait
          sourceUrl={post.url}
          title={title}
          usePlatformPlayer
        />
      ) : (
        <figure className="w-72 max-w-full shrink-0 space-y-2 rounded-lg bg-muted p-4 text-sm">
          <blockquote className="whitespace-pre-line break-words">
            {title}
          </blockquote>
          <figcaption className="text-muted-foreground">
            @{post.creator.handle}
          </figcaption>
        </figure>
      )}
      <div className="min-w-56 flex-1 space-y-3">
        <p className="text-sm font-medium">
          {translate('player.summary', {
            median: formatCompactNumber(post.medianViews),
            multiple: formatOutlierMultiple(post.outlierRatio),
            views: formatCompactNumber(post.views),
          })}
        </p>
        <OutlierBreakdown breakdown={post.breakdown} />
        <p className="text-sm text-muted-foreground">
          {translate(hasPlatformPlayer ? 'player.terms' : 'player.textTerms', {
            date: format.dateTime(new Date(post.countsReadAt), {
              day: 'numeric',
              month: 'short',
            }),
            platform: translate(`platforms.${post.platform}`),
          })}
        </p>
        <div className="flex flex-wrap gap-2">
          {isRemixAvailable ? (
            <Button
              icon={<Repeat2 className="size-4" />}
              label={translate('remix')}
              onClick={() => onRemix(post)}
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
            />
          ) : null}
          {originalUrl ? (
            <Button
              asChild
              icon={<ExternalLink className="size-4" />}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              <a href={originalUrl} rel="noopener noreferrer" target="_blank">
                {translate('openOriginal')}
              </a>
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
