'use client';

import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { InlineMessage } from '@ui/primitives/inline-message';
import Spinner from '@ui/primitives/spinner';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import AdMultiplierPicker from '@/features/ad-multiplier/AdMultiplierPicker';
import AdMultiplierResults from '@/features/ad-multiplier/AdMultiplierResults';
import { useAdMultiplierPeople } from '@/features/ad-multiplier/hooks/use-ad-multiplier-options';
import { useAdMultiplierRuns } from '@/features/ad-multiplier/hooks/use-ad-multiplier-runs';
import type { AdMultiplierDialogProps } from '@/features/ad-multiplier/props/ad-multiplier.props';

/**
 * Makes versions of one video and compares them with it. A video that already
 * has versions opens on those; any other opens on the choices.
 */
export default function AdMultiplierDialog({
  brandId,
  onClose,
  onCreatePost,
  video,
}: AdMultiplierDialogProps) {
  const translate = useTranslations('pages.adMultiplier');
  const { hasError, isLoading, refresh, runs } = useAdMultiplierRuns(
    brandId,
    video.id,
  );
  const { people } = useAdMultiplierPeople(brandId);
  const [runId, setRunId] = useState<string | null>(null);
  const [isPicking, setIsPicking] = useState(false);
  const run = runs.find(({ id }) => id === runId) ?? runs[0];
  const isShowingResults = Boolean(run) && !isPicking;

  return (
    <Dialog onOpenChange={(isOpen) => !isOpen && onClose()} open>
      <DialogContent size="window">
        <DialogHeader className="pr-8">
          <DialogTitle>
            {isShowingResults
              ? translate('resultsTitle', {
                  name: video.metadataLabel || translate('untitled'),
                })
              : translate('title')}
          </DialogTitle>
          <DialogDescription>
            {translate(isShowingResults ? 'resultsDescription' : 'description')}
          </DialogDescription>
        </DialogHeader>
        {hasError ? (
          <InlineMessage role="alert" tone="error">
            {translate('runsFailed')}
          </InlineMessage>
        ) : null}
        {isLoading ? (
          <DialogBody className="flex items-center justify-center">
            <Spinner ariaLabel={translate('loading')} />
          </DialogBody>
        ) : run && !isPicking ? (
          <AdMultiplierResults
            brandId={brandId}
            key={run.id}
            onAddVersions={() => setIsPicking(true)}
            onCreatePost={onCreatePost}
            onSelectRun={setRunId}
            people={people}
            run={run}
            runs={runs}
            video={video}
          />
        ) : (
          <AdMultiplierPicker
            brandId={brandId}
            onStarted={async (started) => {
              await refresh();
              setRunId(started.id);
              setIsPicking(false);
            }}
            onViewVersions={run ? () => setIsPicking(false) : undefined}
            people={people}
            video={video}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
