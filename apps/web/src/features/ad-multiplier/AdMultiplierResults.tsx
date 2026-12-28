'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { AD_MULTIPLIER_ORIGINAL_LOOK } from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import type { IVideo } from '@genfeedai/contracts/interfaces';
import { Button } from '@ui/primitives/button';
import { DialogBody, DialogFooter } from '@ui/primitives/dialog';
import { OptionSelect } from '@ui/primitives/option-select';
import { OptionTileGroup } from '@ui/primitives/option-tile';
import { MetaLine } from '@ui/typography/meta-line';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useRef, useState } from 'react';
import AdMultiplierSection from '@/features/ad-multiplier/AdMultiplierSection';
import AdMultiplierVersionActions from '@/features/ad-multiplier/AdMultiplierVersionActions';
import AdMultiplierVersionCard from '@/features/ad-multiplier/AdMultiplierVersionCard';
import AdMultiplierVideo from '@/features/ad-multiplier/AdMultiplierVideo';
import {
  getAdMultiplierModelName,
  groupLatestVersions,
  isOriginalLook,
  sumRunCredits,
} from '@/features/ad-multiplier/ad-multiplier.util';
import type { AdMultiplierResultsProps } from '@/features/ad-multiplier/props/ad-multiplier.props';
import { useIngredientsById } from '@/hooks/media/use-ingredients-by-id';

/** Every version of one run beside the original, to compare, keep and use. */
export default function AdMultiplierResults({
  brandId,
  onAddVersions,
  onCreatePost,
  onSelectRun,
  people,
  run,
  runs,
  video,
}: AdMultiplierResultsProps) {
  const translate = useTranslations('pages.adMultiplier');
  const locale = useLocale();
  const originalRef = useRef<HTMLVideoElement | null>(null);
  const versionRef = useRef<HTMLVideoElement | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);

  const groups = useMemo(() => groupLatestVersions(run), [run]);
  const versions = groups.flatMap((group) => group.versions);
  const slotOf = ({
    language,
    lookId,
  }: {
    language: string | null;
    lookId: string;
  }) => `${lookId}:${language ?? ''}`;
  // A retry replaces the take in its place, so the pick follows the place.
  const selected =
    versions.find((version) => slotOf(version) === selectedSlot) ??
    versions.find(({ state }) => state === 'ready') ??
    versions[0];
  const assets = useIngredientsById(
    useMemo(
      () =>
        run.versions.flatMap(({ assetId, state }) =>
          assetId && state === 'ready' ? assetId : [],
        ),
      [run.versions],
    ),
  );
  const selectedAsset =
    selected?.state === 'ready' && selected.assetId
      ? assets.get(selected.assetId)
      : undefined;

  const languageNames = new Intl.DisplayNames([locale], { type: 'language' });
  const nameLanguage = (language: string | null) => {
    const code = language ?? (video as IVideo).language;
    return code ? (languageNames.of(code) ?? code) : translate('sameLanguage');
  };
  const namePerson = (lookId: string) =>
    isOriginalLook(lookId)
      ? translate('originalPerson')
      : (people.find(({ imageId }) => imageId === lookId)?.name ??
        translate('libraryPerson', {
          number:
            run.selection.avatars
              .filter(
                ({ imageId }) =>
                  !people.some((person) => person.imageId === imageId),
              )
              .findIndex(({ imageId }) => imageId === lookId) + 1,
        }));

  const { held, spent } = sumRunCredits(run);
  const readyCount = versions.filter(({ state }) => state === 'ready').length;
  const dates = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const playBoth = () => {
    const original = originalRef.current;
    const version = versionRef.current;
    if (!original || !version) return;
    // Two soundtracks at once cannot be compared, so the version is heard.
    original.muted = true;
    for (const element of [original, version]) {
      element.currentTime = 0;
      element.play().catch(() => undefined);
    }
  };

  return (
    <>
      <DialogBody className="grid gap-6 pr-1 md:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div className="grid grid-cols-2 gap-3 self-start md:sticky md:top-0">
          <AdMultiplierVideo
            caption={`${namePerson(AD_MULTIPLIER_ORIGINAL_LOOK)} · ${nameLanguage(null)}`}
            label={translate('original')}
            video={video}
            videoRef={originalRef}
          />
          {selected && selectedAsset ? (
            <AdMultiplierVideo
              caption={`${namePerson(selected.lookId)} · ${nameLanguage(selected.language)}`}
              label={translate('version')}
              video={selectedAsset}
              videoRef={versionRef}
            />
          ) : selected ? (
            <div
              className="flex aspect-[9/16] items-center justify-center rounded-lg bg-foreground/5 p-4 text-center text-sm text-muted-foreground"
              role="status"
            >
              {translate(
                selected.state === 'failed'
                  ? 'versionFailed'
                  : 'versionInProgress',
              )}
            </div>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          {runs.length > 1 ? (
            <OptionSelect
              ariaLabel={translate('chooseRun')}
              onValueChange={onSelectRun}
              options={runs.map(({ createdAt, id }) => ({
                isLiteral: true,
                label: dates.format(new Date(createdAt)),
                value: id,
              }))}
              value={run.id}
            />
          ) : null}
          {groups.map((group) => (
            <AdMultiplierSection
              key={group.lookId}
              title={namePerson(group.lookId)}
            >
              <OptionTileGroup
                ariaLabel={namePerson(group.lookId)}
                className="lg:grid-cols-3"
                columns={2}
                onValueChange={setSelectedSlot}
                value={selected ? slotOf(selected) : undefined}
              >
                {group.versions.map((version) => (
                  <AdMultiplierVersionCard
                    asset={
                      version.assetId ? assets.get(version.assetId) : undefined
                    }
                    key={slotOf(version)}
                    title={nameLanguage(version.language)}
                    value={slotOf(version)}
                    version={version}
                  />
                ))}
              </OptionTileGroup>
            </AdMultiplierSection>
          ))}
          {selected ? (
            <AdMultiplierVersionActions
              asset={selectedAsset}
              brandId={brandId}
              key={selected.id}
              onCreatePost={onCreatePost}
              run={run}
              version={selected}
            />
          ) : null}
        </div>
      </DialogBody>
      <DialogFooter className="flex-col items-stretch border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1" role="status">
          <p className="text-sm font-medium tabular-nums">
            {translate('progress', {
              ready: readyCount,
              total: versions.length,
            })}
          </p>
          <MetaLine
            as="p"
            className="tabular-nums"
            items={[
              translate('spending', { held, spent }),
              run.model && getAdMultiplierModelName(run.model.modelKey),
            ]}
          />
        </div>
        <Button
          isDisabled={!selectedAsset}
          label={translate('playBoth')}
          onClick={playBoth}
          variant={ButtonVariant.SECONDARY}
        />
        <Button
          label={translate('addVersions')}
          onClick={onAddVersions}
          variant={ButtonVariant.SECONDARY}
        />
      </DialogFooter>
    </>
  );
}
