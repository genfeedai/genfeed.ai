import { ButtonVariant } from '@genfeedai/contracts';
import type {
  ClipperReferenceFrameCandidate,
  ClipperReferenceFrameDiagnostic,
} from '@genfeedai/contracts/interfaces';
import { Alert, AlertActions, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import type { ClipperReferenceFrameSelectorProps } from '@/props/studio/clipper.props';

const MAX_VISIBLE_DIAGNOSTICS = 3;

function formatTimestamp(timestampSeconds: number): string {
  const roundedSeconds = Math.max(0, Math.round(timestampSeconds));
  const hours = Math.floor(roundedSeconds / 3_600);
  const minutes = Math.floor((roundedSeconds % 3_600) / 60);
  const seconds = roundedSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function getCandidateLabel(
  candidate: ClipperReferenceFrameCandidate,
  translate: ReturnType<typeof useTranslations>,
): string {
  return translate('referenceFrameAlt', {
    time: formatTimestamp(candidate.timestampSeconds),
  });
}

function renderDiagnostics(
  diagnostics: ClipperReferenceFrameDiagnostic[],
  translate: ReturnType<typeof useTranslations>,
) {
  if (diagnostics.length === 0) {
    return null;
  }

  const visibleDiagnostics = diagnostics.slice(0, MAX_VISIBLE_DIAGNOSTICS);
  const hiddenCount = diagnostics.length - visibleDiagnostics.length;

  return (
    <Alert className="mt-3" size="sm" variant="warning">
      {visibleDiagnostics.map((diagnostic) => (
        <p key={`${diagnostic.code}-${diagnostic.candidateId ?? 'set'}`}>
          {diagnostic.message}
        </p>
      ))}
      {hiddenCount > 0 ? (
        <p className="mt-1 text-muted-foreground">
          {translate('hiddenDiagnostics', { count: hiddenCount })}
        </p>
      ) : null}
    </Alert>
  );
}

export default function ClipperReferenceFrameSelector({
  error,
  onRetry,
  onSelect,
  pendingCandidateId,
  referenceFrames,
}: ClipperReferenceFrameSelectorProps) {
  const translate = useTranslations('pages.studioClipper');

  const selectionLabels = useTranslations('ui.selectionGroups');
  const candidates = referenceFrames?.candidates ?? [];
  const diagnostics = [
    ...(referenceFrames?.diagnostics ?? []),
    ...candidates.flatMap((candidate) => candidate.diagnostics),
  ];
  const availableCandidates = candidates.filter(
    (candidate) => candidate.status === 'available',
  );
  const isUnavailable =
    referenceFrames?.status === 'unavailable' ||
    (referenceFrames !== undefined && availableCandidates.length === 0);

  return (
    <fieldset className="gen-glass-subtle rounded-xl border border-border p-4">
      <legend className="gen-label px-2 text-xs text-foreground">
        {translate('sourceReferenceFrame')}
      </legend>
      <p className="text-sm text-muted-foreground">
        {translate('chooseTheSourceImageThat')}
      </p>

      {!referenceFrames ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {translate('referenceFramesAreNotAvailable')}
        </p>
      ) : referenceFrames.status === 'pending' ? (
        <InlineMessage className="mt-3" size="xs" tone="muted">
          {translate('preparingReferenceFramesYouCan')}
        </InlineMessage>
      ) : isUnavailable ? (
        <InlineMessage className="mt-3" size="xs" tone="muted">
          {translate('noReferenceFramePreviewsAre')}
        </InlineMessage>
      ) : (
        <OptionTileGroup
          ariaLabel={selectionLabels('referenceFrames')}
          className="mt-4 sm:grid-cols-3"
          columns={2}
          onValueChange={onSelect}
          value={referenceFrames.selectedCandidateId ?? undefined}
        >
          {candidates.map((candidate) => {
            const timestamp = formatTimestamp(candidate.timestampSeconds);
            const isAvailable = candidate.status === 'available';
            const isPending = pendingCandidateId === candidate.id;
            const isSelected =
              referenceFrames.selectedCandidateId === candidate.id;

            return (
              <OptionTile
                ariaLabel={translate(
                  isSelected
                    ? 'referenceFrameSelectedAria'
                    : 'referenceFrameSelectAria',
                  { time: timestamp },
                )}
                isBusy={isPending}
                isDisabled={!isAvailable || pendingCandidateId !== null}
                key={candidate.id}
                layout="stack"
                size="none"
                value={candidate.id}
              >
                <span className="relative block aspect-video w-full overflow-hidden bg-muted">
                  {candidate.url ? (
                    <Image
                      alt={getCandidateLabel(candidate, translate)}
                      className="object-cover outline-media"
                      fill
                      sizes="(min-width: 640px) 240px, 50vw"
                      src={candidate.url}
                      unoptimized
                    />
                  ) : (
                    <span className="flex h-full items-center justify-center px-2 text-center text-xs text-muted-foreground">
                      {translate('previewUnavailable')}
                    </span>
                  )}
                </span>
                <span className="flex items-center justify-between gap-2 px-3 py-2">
                  <span className="text-xs font-medium text-foreground">
                    {timestamp}
                  </span>
                  <span className="text-2xs text-muted-foreground">
                    {isPending
                      ? translate('frameSaving')
                      : isSelected
                        ? translate('frameSelected')
                        : candidate.status === 'failed'
                          ? translate('frameUnavailable')
                          : candidate.status === 'pending'
                            ? translate('framePreparing')
                            : translate('frameSelect')}
                  </span>
                </span>
              </OptionTile>
            );
          })}
        </OptionTileGroup>
      )}

      {referenceFrames?.status === 'partial' ? (
        <InlineMessage className="mt-3" size="xs" tone="warning">
          {translate('someReferenceFramesCouldNot')}
        </InlineMessage>
      ) : null}

      {renderDiagnostics(diagnostics, translate)}

      {error ? (
        <Alert className="mt-3" size="sm" variant="destructive">
          <AlertDescription>{error}</AlertDescription>
          <AlertActions>
            <Button
              isDisabled={pendingCandidateId !== null}
              label={translate('retrySelection')}
              onClick={onRetry}
              type="button"
              variant={ButtonVariant.LINK}
              withWrapper={false}
            />
          </AlertActions>
        </Alert>
      ) : null}
    </fieldset>
  );
}
