'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  AD_MULTIPLIER_MAX_VERSIONS,
  type AdMultiplierSelection,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import type {
  AgentArtifactReference,
  IVideo,
} from '@genfeedai/contracts/interfaces';
import { AdMultiplierRunsService } from '@genfeedai/services/content/ad-multiplier-runs.service';
import { getJsonApiErrorMessage } from '@genfeedai/services/core/json-api-error-message';
import {
  getIngredientDimensionsLabel,
  getIngredientDurationLabel,
} from '@genfeedai/utils/media/ingredient-ledger.util';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import ContentLanguagePicker from '@ui/content/language-picker/ContentLanguagePicker';
import { Button } from '@ui/primitives/button';
import { DialogBody, DialogFooter } from '@ui/primitives/dialog';
import { InlineMessage } from '@ui/primitives/inline-message';
import { MetaLine } from '@ui/typography/meta-line';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useRef, useState } from 'react';
import AdMultiplierChangesField from '@/features/ad-multiplier/AdMultiplierChangesField';
import AdMultiplierModelField from '@/features/ad-multiplier/AdMultiplierModelField';
import AdMultiplierPeopleField from '@/features/ad-multiplier/AdMultiplierPeopleField';
import AdMultiplierPrice from '@/features/ad-multiplier/AdMultiplierPrice';
import AdMultiplierSection from '@/features/ad-multiplier/AdMultiplierSection';
import AdMultiplierVideo from '@/features/ad-multiplier/AdMultiplierVideo';
import AdMultiplierVoicesField from '@/features/ad-multiplier/AdMultiplierVoicesField';
import {
  countAdMultiplierVersions,
  EMPTY_AD_MULTIPLIER_PICKS,
  resolvePickedVoices,
  toAdMultiplierSelection,
} from '@/features/ad-multiplier/ad-multiplier.util';
import { useAdMultiplierVoices } from '@/features/ad-multiplier/hooks/use-ad-multiplier-options';
import { useAdMultiplierQuote } from '@/features/ad-multiplier/hooks/use-ad-multiplier-quote';
import type {
  AdMultiplierChangeKind,
  AdMultiplierPerson,
  AdMultiplierPickerProps,
  AdMultiplierPicks,
} from '@/features/ad-multiplier/props/ad-multiplier.props';
import LibraryPickerOverlay from '@/features/library-remix/LibraryPickerOverlay';
import { useIngredientsById } from '@/hooks/media/use-ingredients-by-id';

/** What the Library is open for: a new person, or a picture of a change. */
type LibraryTarget = AdMultiplierChangeKind | 'person';

/** Chooses people, voices, languages and changes, and shows the price. */
export default function AdMultiplierPicker({
  brandId,
  onStarted,
  onViewVersions,
  people: characters,
  video,
}: AdMultiplierPickerProps) {
  const translate = useTranslations('pages.adMultiplier');
  const locale = useLocale();
  const [picks, setPicks] = useState<AdMultiplierPicks>(
    EMPTY_AD_MULTIPLIER_PICKS,
  );
  const [libraryPeople, setLibraryPeople] = useState<AdMultiplierPerson[]>([]);
  const [libraryTarget, setLibraryTarget] = useState<LibraryTarget | null>(
    null,
  );
  const [isStarting, setIsStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  // A start whose answer was lost is repeated under the same id, so it can
  // never make or charge the same versions twice.
  const requestRef = useRef<{ id: string; inputHash: string } | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const getRunsService = useAuthedService((token: string) =>
    AdMultiplierRunsService.getInstance(token),
  );

  const people = useMemo(
    () => [
      ...libraryPeople.filter(
        ({ imageId }) =>
          !characters.some((character) => character.imageId === imageId),
      ),
      ...characters,
    ],
    [characters, libraryPeople],
  );
  const pickedPeople = picks.imageIds.flatMap(
    (imageId) => people.find((person) => person.imageId === imageId) ?? [],
  );
  const images = useIngredientsById(
    useMemo(
      () => [
        ...people.map(({ imageId }) => imageId),
        ...Object.values(picks.changes).flatMap(({ imageId }) => imageId ?? []),
      ],
      [people, picks.changes],
    ),
  );
  const voiceOptions = useAdMultiplierVoices(brandId);
  const voiceIds = resolvePickedVoices(picks, people, voiceOptions.voices);
  // Until the voices are read, a character's saved voice cannot be preselected.
  const isVoicePending =
    voiceOptions.isLoading &&
    pickedPeople.some(
      ({ imageId, ownVoiceId }) =>
        ownVoiceId && picks.voiceIds[imageId] === undefined,
    );

  const selection: AdMultiplierSelection = toAdMultiplierSelection(
    video.id,
    picks,
    voiceIds,
  );
  const versionCount = countAdMultiplierVersions(selection);
  const isPriceable =
    versionCount > 0 && versionCount <= AD_MULTIPLIER_MAX_VERSIONS;
  const price = useAdMultiplierQuote(
    brandId,
    selection,
    isPriceable && !isVoicePending,
  );

  const change = (patch: Partial<AdMultiplierPicks>) => {
    setStartError(null);
    setPicks((current) => ({ ...current, ...patch }));
  };

  const togglePerson = ({ imageId }: AdMultiplierPerson) =>
    change({
      imageIds: picks.imageIds.includes(imageId)
        ? picks.imageIds.filter((id) => id !== imageId)
        : [...picks.imageIds, imageId],
    });

  const pickFromLibrary = (reference: AgentArtifactReference) => {
    if (reference.kind !== 'ingredient' || !libraryTarget) return;
    const imageId = reference.recordId;
    if (libraryTarget === 'person') {
      setLibraryPeople((current) =>
        current.some((person) => person.imageId === imageId)
          ? current
          : [
              ...current,
              {
                imageId,
                name: translate('libraryPerson', {
                  number: current.length + 1,
                }),
              },
            ],
      );
      if (!picks.imageIds.includes(imageId))
        change({ imageIds: [...picks.imageIds, imageId] });
    } else {
      change({
        changes: {
          ...picks.changes,
          [libraryTarget]: {
            imageId,
            instruction: picks.changes[libraryTarget]?.instruction ?? '',
          },
        },
      });
    }
    setLibraryTarget(null);
  };

  const start = async () => {
    if (!price.quote || isStarting) return;
    const { inputHash } = price.quote;
    if (requestRef.current?.inputHash !== inputHash)
      requestRef.current = { id: crypto.randomUUID(), inputHash };
    setIsStarting(true);
    setStartError(null);
    try {
      const service = await getRunsService();
      onStarted(
        await service.start(brandId, {
          clientRequestId: requestRef.current.id,
          inputHash,
          selection,
        }),
      );
      requestRef.current = null;
    } catch (error) {
      setStartError(getJsonApiErrorMessage(error, translate('startFailed')));
      // The price may be what changed, so the next press accepts a fresh one.
      void price.refresh();
    } finally {
      setIsStarting(false);
    }
  };

  if (libraryTarget) {
    return (
      <DialogBody className="flex flex-col gap-3">
        <Button
          className="w-fit"
          label={translate('back')}
          onClick={() => setLibraryTarget(null)}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
        />
        <LibraryPickerOverlay
          brandId={brandId}
          imagesOnly
          onSelect={pickFromLibrary}
        />
      </DialogBody>
    );
  }

  const { language } = video as IVideo;
  const languageName = language
    ? new Intl.DisplayNames([locale], { type: 'language' }).of(language)
    : undefined;

  return (
    <>
      <DialogBody className="grid gap-6 pr-1 md:grid-cols-[13rem_minmax(0,1fr)]">
        <div className="hidden self-start md:sticky md:top-0 md:block">
          <AdMultiplierVideo
            caption={video.metadataLabel || translate('untitled')}
            label={translate('original')}
            video={video}
            videoRef={videoRef}
          />
          <MetaLine
            as="p"
            items={[
              getIngredientDurationLabel(video),
              getIngredientDimensionsLabel(video),
            ]}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <AdMultiplierPeopleField
            images={images}
            onOpenLibrary={() => setLibraryTarget('person')}
            onToggleOriginal={() =>
              change({ hasOriginalPerson: !picks.hasOriginalPerson })
            }
            onTogglePerson={togglePerson}
            people={people}
            picks={picks}
            video={video}
          />
          {pickedPeople.length > 0 ? (
            <AdMultiplierVoicesField
              hasError={voiceOptions.hasError}
              images={images}
              isLoading={voiceOptions.isLoading}
              onChange={(imageId, voiceId) =>
                change({ voiceIds: { ...picks.voiceIds, [imageId]: voiceId } })
              }
              people={pickedPeople}
              voiceIds={voiceIds}
              voices={voiceOptions.voices}
            />
          ) : null}
          <AdMultiplierSection title={translate('languages')}>
            <p className="text-xs text-muted-foreground">
              {languageName
                ? translate('originalLanguage', { language: languageName })
                : translate('spokenLanguage')}
            </p>
            <ContentLanguagePicker
              ariaLabel={translate('languages')}
              excludedLanguage={language}
              languages={picks.languages}
              onChange={(languages) => change({ languages })}
            />
          </AdMultiplierSection>
          <div>
            <AdMultiplierChangesField
              changes={picks.changes}
              images={images}
              onChange={(changes) => change({ changes })}
              onOpenLibrary={setLibraryTarget}
            />
            <AdMultiplierModelField
              modelKey={picks.modelKey}
              onChange={(modelKey) => change({ modelKey })}
              quote={price.quote}
            />
          </div>
        </div>
      </DialogBody>
      <DialogFooter className="flex-col items-stretch border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <AdMultiplierPrice
            error={price.error}
            hasNewVoice={voiceIds.size > 0}
            isLoading={price.isLoading}
            quote={price.quote}
            versionCount={versionCount}
          />
          {startError ? (
            <InlineMessage role="alert" tone="error">
              {startError}
            </InlineMessage>
          ) : null}
        </div>
        {onViewVersions ? (
          <Button
            label={translate('viewVersions')}
            onClick={onViewVersions}
            variant={ButtonVariant.SECONDARY}
          />
        ) : null}
        <Button
          isDisabled={!price.quote || price.isLoading || isVoicePending}
          isLoading={isStarting}
          label={translate('generate', { count: versionCount })}
          onClick={start}
        />
      </DialogFooter>
    </>
  );
}
