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
import { Button } from '@ui/primitives/button';
import { DialogBody, DialogFooter } from '@ui/primitives/dialog';
import { InlineMessage } from '@ui/primitives/inline-message';
import { MetaLine } from '@ui/typography/meta-line';
import { useTranslations } from 'next-intl';
import { useMemo, useRef, useState } from 'react';
import AdMultiplierChangesField from '@/features/ad-multiplier/AdMultiplierChangesField';
import AdMultiplierLanguagesField from '@/features/ad-multiplier/AdMultiplierLanguagesField';
import AdMultiplierModelField from '@/features/ad-multiplier/AdMultiplierModelField';
import AdMultiplierPeopleField from '@/features/ad-multiplier/AdMultiplierPeopleField';
import AdMultiplierPrice from '@/features/ad-multiplier/AdMultiplierPrice';
import AdMultiplierVideo from '@/features/ad-multiplier/AdMultiplierVideo';
import AdMultiplierVoicesField from '@/features/ad-multiplier/AdMultiplierVoicesField';
import {
  checkAdMultiplierVideo,
  countAdMultiplierVersions,
  EMPTY_AD_MULTIPLIER_PICKS,
  getMissingVoiceSuppliers,
  getUsableVoices,
  hasAdMultiplierEdit,
  resolvePickedVoices,
  toAdMultiplierSelection,
} from '@/features/ad-multiplier/ad-multiplier.util';
import {
  useAdMultiplierAccounts,
  useAdMultiplierVoices,
} from '@/features/ad-multiplier/hooks/use-ad-multiplier-options';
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
  const { accounts, isLoading: isReadingAccounts } =
    useAdMultiplierAccounts(brandId);
  const voices = getUsableVoices(voiceOptions.voices, accounts);
  const voiceIds = resolvePickedVoices(picks, people, voices);
  const isReadingVoices = voiceOptions.isLoading || isReadingAccounts;
  // Until the voices are read, a character's saved voice cannot be preselected.
  const isVoicePending =
    isReadingVoices &&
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
  const {
    limits,
    problem,
    video: measured,
  } = checkAdMultiplierVideo(video, picks.modelKey);
  const limitText =
    problem === 'long' || problem === 'short'
      ? translate(problem === 'long' ? 'videoLong' : 'videoShort', {
          max: limits.seconds.max,
          min: limits.seconds.min,
          // Not rounded: 30.04 seconds is refused, and must not read as 30.
          seconds: measured.duration ?? 0,
        })
      : problem
        ? translate(problem === 'small' ? 'videoSmall' : 'videoLarge', {
            height: String(measured.height),
            side: problem === 'small' ? limits.sidePx.min : limits.sidePx.max,
            width: String(measured.width),
          })
        : translate('videoLimits', {
            max: limits.seconds.max,
            min: limits.seconds.min,
            side: limits.sidePx.min,
          });
  // The API would refuse this price for the same reason, so it is not asked.
  const isVideoRefused = Boolean(problem) && hasAdMultiplierEdit(selection);
  const price = useAdMultiplierQuote(
    brandId,
    selection,
    isPriceable && !isVoicePending && !isVideoRefused,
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

  const pickedVoiceIds = new Set(voiceIds.values());

  return (
    <>
      <DialogBody className="flex flex-col gap-6 pr-1 md:flex-row">
        <div className="hidden w-52 shrink-0 self-start md:sticky md:top-0 md:block">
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
        <div className="flex min-w-0 flex-col gap-6 md:flex-1">
          <InlineMessage size="xs" tone={problem ? 'error' : 'muted'}>
            {limitText}
          </InlineMessage>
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
              isLoading={isReadingVoices}
              missingSuppliers={getMissingVoiceSuppliers(
                accounts,
                pickedPeople,
                voiceOptions.voices,
              )}
              onChange={(imageId, voiceId) =>
                change({ voiceIds: { ...picks.voiceIds, [imageId]: voiceId } })
              }
              people={pickedPeople}
              voiceIds={voiceIds}
              voices={voices}
            />
          ) : null}
          <AdMultiplierLanguagesField
            accounts={accounts}
            language={(video as IVideo).language}
            languages={picks.languages}
            onChange={(languages) => change({ languages })}
          />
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
            error={isVideoRefused ? limitText : price.error}
            isLoading={price.isLoading}
            quote={price.quote}
            versionCount={versionCount}
            voiceSuppliers={voices.flatMap(({ id, source }) =>
              pickedVoiceIds.has(id) ? [source] : [],
            )}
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
