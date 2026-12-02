'use client';

import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import Spinner from '@ui/primitives/spinner';
import { ImagePlus, TriangleAlert } from 'lucide-react';
import NextImage from 'next/image';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { StoryboardInspectorProps } from '@/features/studio/props/storyboard.props';

type InspectorTab = 'shots' | 'details' | 'references' | 'cast' | 'assets';

/** Body of the shell's context sidebar for a storyboard run. */
export default function StoryboardInspector({
  assets,
  assetCount = 0,
  cast,
  castCount,
  details,
  isStillActionDisabled = false,
  missingStillCount = 0,
  onGenerateMissingStills,
  onSelectShot,
  references,
  referenceCount,
  selectedShotId,
  shots,
  totalSeconds,
  isSlideshow = false,
}: StoryboardInspectorProps) {
  const translate = useTranslations('pages.studioStoryboard.inspector');
  const translateWorkspace = useTranslations(
    'pages.studioStoryboard.workspace',
  );
  const [tab, setTab] = useState<InspectorTab>('shots');
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="storyboard-inspector">
      <SegmentedControl
        ariaLabel={translate('tabs')}
        onValueChange={setTab}
        options={[
          {
            badge: <span className="tabular-nums">{shots.length}</span>,
            label: translateWorkspace('shots'),
            value: 'shots',
          },
          { label: translate('details'), value: 'details' },
          {
            badge: <span className="tabular-nums">{referenceCount}</span>,
            label: translate('references'),
            value: 'references',
          },
          {
            badge: <span className="tabular-nums">{castCount}</span>,
            label: translate('cast'),
            value: 'cast',
          },
          ...(assets
            ? [
                {
                  badge: <span className="tabular-nums">{assetCount}</span>,
                  label: translate('assets'),
                  value: 'assets' as const,
                },
              ]
            : []),
        ]}
        value={tab}
      />
      {tab === 'shots' ? (
        shots.length ? (
          <div className="flex flex-col gap-1">
            <p className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{translate('shotList')}</span>
              {isSlideshow ? null : (
                <span className="tabular-nums">
                  {translateWorkspace('seconds', { seconds: totalSeconds })}
                </span>
              )}
            </p>
            {shots.map((shot) => (
              <Button
                key={shot.id}
                variant={ButtonVariant.UNSTYLED}
                withWrapper={false}
                ariaLabel={translate('jumpToShot', {
                  ordinal: shot.ordinal,
                  name: shot.name,
                })}
                aria-pressed={selectedShotId === shot.id}
                onClick={() => onSelectShot(shot.id)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-md p-1.5 text-left hover:bg-hover',
                  selectedShotId === shot.id && 'bg-hover',
                )}
              >
                <span className="relative block h-10 w-6 shrink-0 overflow-hidden rounded-sm border border-border bg-muted">
                  {shot.stillUrl ? (
                    <NextImage
                      src={shot.stillUrl}
                      alt=""
                      fill
                      unoptimized
                      sizes="24px"
                      className="object-cover"
                    />
                  ) : null}
                </span>
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {String(shot.ordinal).padStart(2, '0')}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                  {shot.name}
                </span>
                {shot.stillFreshness === 'generating' ? (
                  <Spinner
                    ariaLabel={translate('stillGenerating')}
                    className="text-muted-foreground"
                    size={ComponentSize.SM}
                  />
                ) : shot.isStillFresh ? null : (
                  <TriangleAlert
                    className="size-3.5 shrink-0 text-warning"
                    aria-label={translate('stillOutOfDate')}
                  />
                )}
                {isSlideshow ? null : (
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {shot.durationSeconds === null
                      ? translate('durationUnset')
                      : translateWorkspace('seconds', {
                          seconds: shot.durationSeconds,
                        })}
                  </span>
                )}
              </Button>
            ))}
            {onGenerateMissingStills && missingStillCount > 0 ? (
              <Button
                className="mt-2 self-start"
                icon={<ImagePlus className="size-4" />}
                isDisabled={isStillActionDisabled}
                label={translate('generateMissingStills', {
                  count: missingStillCount,
                })}
                onClick={onGenerateMissingStills}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              />
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {translate('noShots')}
          </p>
        )
      ) : null}
      {tab === 'details' ? details : null}
      {tab === 'references' ? references : null}
      {tab === 'cast' ? cast : null}
      {tab === 'assets' ? assets : null}
    </div>
  );
}
