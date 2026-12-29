import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
} from '@genfeedai/contracts';
import type { IMetadata } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { ListRowSoundProps } from '@genfeedai/props/content/list.props';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { CONTENT_ICON_CLASS } from '@ui-constants/shell-chrome.constant';
import { Pause, Play } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { MouseEvent } from 'react';

function renderLegacyPlaybackControl({
  ingredient,
  isActive,
  onPlay,
}: Pick<ListRowSoundProps, 'ingredient' | 'isActive' | 'onPlay'>) {
  if (!ingredient || !onPlay) {
    return null;
  }

  return (
    <Button
      icon={
        ingredient.isPlaying ? (
          <Pause className={CONTENT_ICON_CLASS} aria-hidden="true" />
        ) : (
          <Play className={CONTENT_ICON_CLASS} aria-hidden="true" />
        )
      }
      ariaLabel={ingredient.isPlaying ? 'Pause sound' : 'Play sound'}
      variant={isActive ? ButtonVariant.SECONDARY : ButtonVariant.DEFAULT}
      size={ButtonSize.ICON}
      className="size-11 transition-colors duration-200 lg:size-8 [&_svg]:size-4"
      onClick={(event: MouseEvent) => onPlay(event, ingredient)}
    />
  );
}

export default function ListRowSound({
  actions,
  badges,
  className,
  index,
  ingredient,
  isActive,
  isSelected = false,
  leading,
  metaPrimary,
  metaSecondary,
  onClick = () => {},
  onPlay,
  onRowClick,
  playbackControl,
  providerLabel,
  stats,
  subtitle,
  title,
}: ListRowSoundProps) {
  const translate = useTranslations('ui.assetLabel');
  const metadata = ingredient?.metadata as IMetadata | undefined;
  const resolvedTitle =
    title ?? (metadata?.label?.trim() || translate('untitled'));
  const resolvedSubtitle = subtitle ?? metadata?.description;
  const resolvedProvider = providerLabel ?? ingredient?.provider;
  const resolvedPlaybackControl =
    playbackControl ??
    renderLegacyPlaybackControl({
      ingredient,
      isActive: isActive ?? isSelected,
      onPlay,
    });
  const activateRow = () => {
    if (ingredient) {
      onClick(ingredient.id);
    }
    onRowClick?.();
  };
  return (
    <li>
      <Card
        isInteractive
        isSelected={isActive ?? isSelected}
        padding={CardPadding.SM}
        gap={CardGap.LG}
        className={cn('group', onRowClick && 'cursor-pointer', className)}
        bodyClassName="grid min-h-20 grid-cols-[auto_minmax(0,1fr)] items-center lg:grid-cols-[auto_minmax(0,1fr)_auto]"
      >
        <div className="flex min-w-0 items-center gap-3">
          {leading ?? (
            <div className="flex size-11 items-center justify-center rounded-full border border-border bg-tertiary text-sm font-medium text-foreground/70 lg:size-10">
              {typeof index === 'number' ? (
                <span className="tabular-nums">{index + 1}</span>
              ) : (
                <Play className="size-4" />
              )}
            </div>
          )}
          {resolvedPlaybackControl ? (
            <div className="shrink-0">{resolvedPlaybackControl}</div>
          ) : null}
        </div>

        <Button
          className="grid min-w-0 grid-cols-1 items-center gap-3 rounded text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:grid-cols-[minmax(0,2.4fr)_minmax(8rem,1.4fr)] lg:grid-cols-[minmax(0,2.4fr)_minmax(11.25rem,1.4fr)_minmax(7.5rem,0.8fr)] lg:gap-4"
          onClick={activateRow}
          type="button"
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
        >
          <div className="min-w-0 space-y-1">
            <div className="truncate text-sm font-semibold text-foreground">
              {resolvedTitle}
            </div>
            {resolvedSubtitle ? (
              <div className="truncate text-sm text-muted-foreground">
                {resolvedSubtitle}
              </div>
            ) : null}
            {badges ? (
              <div className="flex flex-wrap items-center gap-2">{badges}</div>
            ) : null}
          </div>

          <div className="min-w-0 space-y-1 text-sm text-muted-foreground">
            {resolvedProvider ? (
              <div className="truncate font-medium text-foreground/90">
                {resolvedProvider}
              </div>
            ) : null}
            {metaPrimary ? (
              <div
                className={cn(
                  'min-w-0',
                  (typeof metaPrimary === 'string' ||
                    typeof metaPrimary === 'number') &&
                    'truncate',
                )}
              >
                {metaPrimary}
              </div>
            ) : null}
            {metaSecondary ? (
              <div className="truncate text-xs">{metaSecondary}</div>
            ) : null}
          </div>

          <div className="min-w-0 text-sm text-muted-foreground sm:col-span-2 lg:col-span-1">
            {stats}
          </div>
        </Button>

        {actions ? (
          <div className="col-start-2 flex min-h-11 min-w-0 flex-wrap items-center justify-start gap-2 lg:col-start-3 lg:min-h-0 lg:shrink-0 lg:flex-nowrap lg:justify-end">
            {actions}
          </div>
        ) : null}
      </Card>
    </li>
  );
}
