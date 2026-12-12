'use client';

import { ButtonVariant, LIBRARY_SHELF_LABELS } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { useIngredientActions } from '@genfeedai/hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions';
import {
  formatIngredientFileSize,
  getIngredientDimensionsLabel,
  getIngredientDurationLabel,
  getIngredientModelLabel,
  getIngredientPromptText,
} from '@genfeedai/utils/media/ingredient-ledger.util';
import { isVideoIngredient } from '@genfeedai/utils/media/ingredient-type.util';
import {
  LightboxSlide,
  LightboxThumbnail,
} from '@ui/layouts/lightbox/LightboxMedia';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { Toggle } from '@ui/primitives/toggle';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useRef, useState } from 'react';
import { getIngredientShelf } from '@/components/ingredients/inspector/ingredient-shelf.util';

interface LibraryMediaDialogProps {
  items: IIngredient[];
  startIndex: number;
  open: boolean;
  onClose: () => void;
}

/** Mount only while open: closing releases playback and leaves the grid and inspector mounted. */
export default function LibraryMediaDialog(props: LibraryMediaDialogProps) {
  return props.open && props.items.length > 0 ? (
    <LibraryMediaSession {...props} />
  ) : null;
}

function LibraryMediaSession({
  items,
  startIndex,
  onClose,
}: LibraryMediaDialogProps) {
  const translate = useTranslations('pages.library.preview');
  const [index, setIndex] = useState(
    Math.min(Math.max(0, startIndex), items.length - 1),
  );
  const opener = useRef(document.activeElement as HTMLElement | null);
  const positions = useRef(new Map<string, number>());
  const initializedMedia = useRef(new WeakSet<HTMLVideoElement>());
  const initialId = items[startIndex]?.id;
  const bindPlayback = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node) return;
      const source = Array.from(
        document.querySelectorAll<HTMLElement>('[data-library-media-id]'),
      )
        .find((element) => element.dataset.libraryMediaId === initialId)
        ?.querySelector('video');
      if (source && initialId) {
        positions.current.set(initialId, source.currentTime);
        source.pause();
      }
      return () => {
        for (const video of node.querySelectorAll('video')) {
          const id = video.closest<HTMLElement>('[data-preview-media-id]')
            ?.dataset.previewMediaId;
          if (id && initializedMedia.current.has(video))
            positions.current.set(id, video.currentTime);
          video.pause();
        }
        if (source && initialId && source.isConnected) {
          source.pause();
          source.currentTime =
            positions.current.get(initialId) ?? source.currentTime;
        }
      };
    },
    [initialId],
  );
  const item = items[Math.min(index, items.length - 1)];
  const bindMedia = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node) return;
      return () => {
        const video = node.querySelector('video');
        if (video) {
          if (initializedMedia.current.has(video))
            positions.current.set(item.id, video.currentTime);
          video.pause();
        }
      };
    },
    [item.id],
  );
  const shelf = getIngredientShelf(item);
  const label = item.metadataLabel || translate('untitled');
  const { handlers } = useIngredientActions({});
  const metadata = [
    getIngredientDimensionsLabel(item),
    getIngredientDurationLabel(item),
    formatIngredientFileSize(item.fileSize),
    getIngredientModelLabel(item),
  ].filter(Boolean);
  const prompt = getIngredientPromptText(item);
  const navigate = (next: number) =>
    setIndex(Math.min(Math.max(0, next), items.length - 1));

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        ref={bindPlayback}
        size="2xl"
        className="w-[calc(100%-2rem)] gap-0 overflow-hidden p-0"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          opener.current?.focus({ preventScroll: true });
        }}
      >
        <DialogHeader className="border-b border-border p-4 pr-12">
          <DialogTitle className="truncate">{label}</DialogTitle>
          <DialogDescription>
            {translate('position', {
              current: Math.min(index + 1, items.length),
              total: items.length,
            })}{' '}
            · {shelf ? LIBRARY_SHELF_LABELS[shelf] : item.category}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="min-h-0 p-0">
          <div className="grid min-h-0 md:grid-cols-[minmax(0,1fr)_17rem]">
            <div className="min-w-0 bg-muted/40">
              <div
                className="relative h-[40dvh] min-h-48 md:h-[54dvh]"
                key={item.id}
                data-preview-media-id={item.id}
                ref={bindMedia}
                onTimeUpdateCapture={(event) => {
                  if (
                    event.target instanceof HTMLVideoElement &&
                    initializedMedia.current.has(event.target)
                  )
                    positions.current.set(item.id, event.target.currentTime);
                }}
                onLoadedMetadataCapture={(event) => {
                  if (event.target instanceof HTMLVideoElement) {
                    event.target.currentTime =
                      positions.current.get(item.id) ?? 0;
                    initializedMedia.current.add(event.target);
                  }
                }}
              >
                <LightboxSlide
                  item={item}
                  isVideo={isVideoIngredient(item)}
                  isActive
                  ariaLabel={label}
                />
              </div>
              <div className="flex items-center justify-between border-t border-border p-2">
                <Button
                  ariaLabel={translate('previous')}
                  disabled={index === 0}
                  onClick={() => navigate(index - 1)}
                  variant={ButtonVariant.GHOST}
                  icon={<ChevronLeft className="size-4" />}
                >
                  {translate('previous')}
                </Button>
                <span className="text-xs text-muted-foreground" role="status">
                  {translate('position', {
                    current: Math.min(index + 1, items.length),
                    total: items.length,
                  })}
                </span>
                <Button
                  ariaLabel={translate('next')}
                  disabled={index >= items.length - 1}
                  onClick={() => navigate(index + 1)}
                  variant={ButtonVariant.GHOST}
                  icon={<ChevronRight className="size-4" />}
                >
                  {translate('next')}
                </Button>
              </div>
            </div>
            <aside className="max-h-44 space-y-4 overflow-auto border-t border-border p-4 md:max-h-[62dvh] md:border-t-0 md:border-l">
              <p className="text-xs text-muted-foreground">
                {metadata.join(' · ')}
              </p>
              {prompt ? (
                <div>
                  <h3 className="mb-2 text-sm font-medium">
                    {translate('prompt')}
                  </h3>
                  <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">
                    {prompt}
                  </p>
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={ButtonVariant.SECONDARY}
                  onClick={() => handlers.handleDownload(item)}
                >
                  {translate('download')}
                </Button>
                <Button
                  variant={ButtonVariant.GHOST}
                  onClick={() => handlers.handleShare(item)}
                >
                  {translate('share')}
                </Button>
              </div>
            </aside>
          </div>
          <div
            className="flex gap-2 overflow-x-auto border-t border-border p-3"
            role="group"
            aria-label={translate('thumbnails')}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
                return;
              event.preventDefault();
              const next = Math.min(
                Math.max(0, index + (event.key === 'ArrowLeft' ? -1 : 1)),
                items.length - 1,
              );
              navigate(next);
              event.currentTarget.querySelectorAll('button')[next]?.focus();
            }}
          >
            {items.map((asset, assetIndex) => (
              <Toggle
                variant="outline"
                key={asset.id}
                type="button"
                aria-label={translate('showAsset', {
                  name: asset.metadataLabel || translate('untitled'),
                })}
                pressed={assetIndex === index}
                onPressedChange={() => navigate(assetIndex)}
                className="relative h-14 w-20 shrink-0 overflow-hidden"
              >
                <span className="relative block h-10 w-16 overflow-hidden">
                  <LightboxThumbnail
                    item={asset}
                    isVideo={isVideoIngredient(asset)}
                  />
                </span>
                {isVideoIngredient(asset) ? (
                  <span className="absolute inset-x-0 bottom-0 bg-background/90 text-center text-2xs">
                    {translate('video')}
                  </span>
                ) : null}
              </Toggle>
            ))}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
