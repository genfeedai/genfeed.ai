'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthorizedMediaPreview } from '@hooks/media/use-authorized-media-preview';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeaderClose,
  DialogTitle,
} from '@ui/primitives/dialog';
import { InlineMessage } from '@ui/primitives/inline-message';
import { ChevronLeft, ChevronRight, ImageOff } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { resolveFocusedStudioJobs } from '@/features/studio/playground/utils/studio-playground-gallery';
import { studioAssetAccessibleLabel } from '@/features/studio/playground/utils/studio-playground-recipe';
import type {
  StudioPlaygroundFocusedPreviewProps,
  StudioPlaygroundFocusedThumbnailProps,
} from '@/features/studio/props/studio-playground.props';

function FocusedThumbnail({
  job,
  isSelected,
  onSelect,
}: StudioPlaygroundFocusedThumbnailProps) {
  const untitledLabel = useTranslations('ui.assetLabel')('untitled');
  const preview = useAuthorizedMediaPreview(job.ingredient ?? null);
  const src = preview
    ? preview.state === 'READY'
      ? job.type === 'image' || job.type === 'image-edit'
        ? preview.url
        : job.ingredient?.thumbnailUrl
      : null
    : job.ingredient?.thumbnailUrl;
  const label = studioAssetAccessibleLabel(job, untitledLabel);
  return (
    <Button
      ariaLabel={label}
      aria-pressed={isSelected}
      className={`relative h-16 w-20 shrink-0 overflow-hidden rounded-md p-0 ${isSelected ? 'ring-2 ring-ring ring-offset-2 ring-offset-background' : ''}`}
      onClick={() => onSelect(job)}
      variant={ButtonVariant.GHOST}
      withWrapper={false}
    >
      {src ? (
        <Image alt="" className="object-cover" fill sizes="80px" src={src} />
      ) : (
        <ImageOff aria-hidden="true" className="size-5 text-muted-foreground" />
      )}
    </Button>
  );
}

/**
 * One asset in a full-size modal over the gallery. The gallery and the
 * composer stay mounted underneath, so the draft and scroll position survive.
 */
export default function StudioPlaygroundFocusedPreview({
  children,
  job,
  jobs,
  onClose,
  onSelect,
}: StudioPlaygroundFocusedPreviewProps) {
  const untitledLabel = useTranslations('ui.assetLabel')('untitled');
  const translate = useTranslations('pages.studioPlayground.focusedPreview');
  const { brandId } = useBrand();
  const { orgId } = useAuthIdentity();
  const isInScope = (candidate: typeof job) =>
    !candidate.ingredient ||
    (!candidate.ingredient.isDeleted &&
      candidate.ingredient.brandId === brandId &&
      (!orgId ||
        !candidate.ingredient.organizationId ||
        candidate.ingredient.organizationId === orgId));
  const navigation = jobs.filter(
    (candidate) => isInScope(candidate) && !candidate.ingredient?.isDeleted,
  );
  const groups = resolveFocusedStudioJobs(job, navigation);
  const index = navigation.findIndex((candidate) => candidate.id === job.id);
  const isJobInScope = isInScope(job);
  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      <DialogContent
        size="full"
        className="w-full gap-0 overflow-hidden p-0"
        data-testid="studio-focused-preview"
        showCloseButton={false}
        // The opener may have unmounted; the workspace returns focus itself.
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          // Escape in a text field (an edit instruction) must not drop it.
          const target = event.target instanceof Element ? event.target : null;
          if (target?.closest('input, textarea, [contenteditable="true"]'))
            event.preventDefault();
        }}
      >
        <DialogHeader className="flex-row items-center gap-3 py-3 pr-3 pl-6 text-left">
          <DialogTitle className="min-w-0 flex-1 truncate">
            {translate('title')}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {studioAssetAccessibleLabel(job, untitledLabel)}
          </DialogDescription>
          <div className="flex items-center gap-1">
            {isJobInScope ? (
              <>
                <Button
                  ariaLabel={translate('previous')}
                  icon={<ChevronLeft className="size-4" />}
                  isDisabled={index <= 0}
                  onClick={() => {
                    const previous = navigation[index - 1];
                    if (previous) onSelect(previous);
                  }}
                  size={ButtonSize.ICON}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                />
                <Button
                  ariaLabel={translate('next')}
                  icon={<ChevronRight className="size-4" />}
                  isDisabled={index < 0 || index >= navigation.length - 1}
                  onClick={() => {
                    const next = navigation[index + 1];
                    if (next) onSelect(next);
                  }}
                  size={ButtonSize.ICON}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                />
              </>
            ) : null}
            <DialogHeaderClose />
          </div>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4 px-6 pb-6">
          {isJobInScope ? (
            <>
              {children}
              <div
                aria-live="polite"
                role="status"
                className="text-xs text-muted-foreground"
              >
                {translate('loadedOnly')}
              </div>
              {(
                [
                  ['related', groups.related],
                  ['recent', groups.recent],
                ] as const
              ).map(([key, group]) =>
                group.length > 0 ? (
                  <div key={key} className="min-w-0">
                    <p className="mb-2 text-xs font-medium">{translate(key)}</p>
                    <div
                      aria-label={translate(key)}
                      role="group"
                      className="flex gap-3 overflow-x-auto p-1"
                    >
                      {group.map((candidate) => (
                        <FocusedThumbnail
                          key={candidate.id}
                          job={candidate}
                          isSelected={candidate.id === job.id}
                          onSelect={onSelect}
                        />
                      ))}
                    </div>
                  </div>
                ) : null,
              )}
            </>
          ) : (
            <InlineMessage tone="muted">
              {translate('unavailable')}
            </InlineMessage>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
