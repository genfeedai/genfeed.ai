'use client';

import { ButtonVariant, CardEmptySize } from '@genfeedai/contracts';
import type {
  ILibraryAutoSortApplyResult,
  ILibraryAutoSortSuggestion,
  LibraryAutoSortFiledKind,
} from '@genfeedai/contracts/api-types/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import { NotificationsService } from '@services/core/notifications.service';
import Loading from '@ui/loading/default/Loading';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { EmptyState } from '@ui/primitives/empty-state';
import { Input } from '@ui/primitives/input';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { MetaLine } from '@ui/typography/meta-line';
import { Check, Image as ImageIcon, Sparkles } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import {
  buildLibraryAutoSortApplyGroups,
  hasBlankLibraryAutoSortLabel,
} from '@/features/library/components/auto-sort/library-auto-sort-apply';
import { useLibraryAutoSort } from '@/features/library/hooks/use-library-auto-sort';
import type {
  LibraryAutoSortGroupCardProps,
  LibraryAutoSortThumbnailProps,
} from '@/features/library/props/library-auto-sort.props';

/** Long enough to read the toast and change one's mind. */
const UNDO_TOAST_DURATION_MS = 15_000;

function AutoSortThumbnail({
  isDisabled,
  isExcluded = false,
  item,
  onToggle,
}: LibraryAutoSortThumbnailProps) {
  const [hasFailed, setHasFailed] = useState(false);
  const preview =
    item.thumbnailUrl && !hasFailed ? (
      <Image
        alt=""
        className="object-cover"
        fill
        onError={() => setHasFailed(true)}
        sizes="96px"
        src={item.thumbnailUrl}
        unoptimized
      />
    ) : (
      <ImageIcon
        aria-hidden
        className="absolute inset-0 m-auto size-5 text-muted-foreground"
      />
    );

  if (!onToggle) {
    return (
      <SimpleTooltip label={item.reason}>
        <div className="relative aspect-square overflow-hidden rounded-md bg-muted">
          {preview}
        </div>
      </SimpleTooltip>
    );
  }

  // The tile owns the look, focus ring included; the button only fills it.
  return (
    <div
      className={cn(
        'relative aspect-square overflow-hidden rounded-md bg-muted ring-offset-background transition-opacity has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2',
        isExcluded && 'opacity-35',
      )}
    >
      <Button
        aria-pressed={!isExcluded}
        ariaLabel={item.reason}
        className="absolute inset-0 size-full outline-hidden"
        isDisabled={isDisabled}
        onClick={onToggle}
        tooltip={item.reason}
        variant={ButtonVariant.UNSTYLED}
        withWrapper={false}
      >
        {preview}
        {isExcluded ? null : (
          <span className="absolute top-1 right-1 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Check aria-hidden className="size-3.5" strokeWidth={3} />
          </span>
        )}
      </Button>
    </div>
  );
}

function AutoSortGroupCard({
  excludedIds,
  group,
  isDisabled,
  label,
  onLabelChange,
  onToggleItem,
}: LibraryAutoSortGroupCardProps) {
  const translate = useTranslations('pages.library.autoSort');
  const keptCount = group.items.filter(
    (item) => !excludedIds.has(item.id),
  ).length;

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <Input
          aria-label={translate('folderLabel')}
          className="min-w-0 flex-1"
          isDisabled={isDisabled}
          maxLength={80}
          onChange={(event) => onLabelChange(event.target.value)}
          value={label}
        />
        <MetaLine
          className="shrink-0"
          items={[
            translate('keptCount', {
              kept: keptCount,
              total: group.items.length,
            }),
            group.folderId && label.trim() === group.folderLabel
              ? translate('existingFolder')
              : translate('newFolder'),
          ]}
        />
      </div>
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
        {group.items.map((item) => (
          <AutoSortThumbnail
            isDisabled={isDisabled}
            isExcluded={excludedIds.has(item.id)}
            item={item}
            key={item.id}
            onToggle={() => onToggleItem(item.id)}
          />
        ))}
      </div>
    </section>
  );
}

/**
 * Library auto-sort (#13075): the Imported page's Auto-sort button. A click
 * asks for a folder per unfiled image, which costs credits for each image the
 * vision model has not read before; nothing moves until the member reviews
 * the folders and applies them, and an applied sort can be undone from the
 * toast.
 */
export default function LibraryAutoSortAction() {
  const translate = useTranslations('pages.library.autoSort');
  const { apply, isApplying, isSuggesting, suggest, undo } =
    useLibraryAutoSort();
  const [isOpen, setIsOpen] = useState(false);
  const [suggestion, setSuggestion] =
    useState<ILibraryAutoSortSuggestion | null>(null);
  const [labels, setLabels] = useState<
    Partial<Record<LibraryAutoSortFiledKind, string>>
  >({});
  const [excludedIds, setExcludedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const applyGroups = useMemo(
    () =>
      suggestion
        ? buildLibraryAutoSortApplyGroups(
            suggestion.groups,
            labels,
            excludedIds,
          )
        : [],
    [excludedIds, labels, suggestion],
  );
  const keptCount = applyGroups.reduce(
    (count, group) => count + group.ingredientIds.length,
    0,
  );
  const isApplyBlocked =
    keptCount === 0 || hasBlankLibraryAutoSortLabel(applyGroups);

  const handleOpen = async (): Promise<void> => {
    setSuggestion(null);
    setLabels({});
    setExcludedIds(new Set());
    setIsOpen(true);
    const result = await suggest();
    if (!result) {
      setIsOpen(false);
      NotificationsService.getInstance().error(translate('suggestFailed'));
      return;
    }
    setSuggestion(result);
  };

  const handleToggleItem = (id: string): void => {
    setExcludedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleUndo = async (
    result: ILibraryAutoSortApplyResult,
  ): Promise<void> => {
    const notifications = NotificationsService.getInstance();
    const undone = await undo({
      createdFolderIds: result.createdFolderIds,
      moves: result.moves,
    });
    if (!undone) {
      notifications.error(translate('undoFailed'));
      return;
    }
    notifications.success(
      translate('undone', { count: undone.restoredIds.length }),
    );
  };

  const handleApply = async (): Promise<void> => {
    const notifications = NotificationsService.getInstance();
    const result = await apply(applyGroups);
    if (!result) {
      notifications.error(translate('applyFailed'));
      return;
    }
    setIsOpen(false);
    const movedCount = result.moves.reduce(
      (count, move) => count + move.ingredientIds.length,
      0,
    );
    if (movedCount === 0) {
      notifications.info(translate('nothingMoved'));
      return;
    }
    notifications.success(
      translate('applied', {
        count: movedCount,
        folders: result.moves.length,
      }),
      {
        actionLabel: translate('undo'),
        description:
          result.skippedIds.length > 0
            ? translate('skipped', { count: result.skippedIds.length })
            : undefined,
        duration: UNDO_TOAST_DURATION_MS,
        onAction: () => {
          void handleUndo(result);
        },
      },
    );
  };

  const renderBody = () => {
    if (isSuggesting || !suggestion) {
      return <Loading isFullSize={false} message={translate('reading')} />;
    }
    if (suggestion.groups.length === 0 && suggestion.unsorted.length === 0) {
      return <EmptyState size={CardEmptySize.SM} title={translate('empty')} />;
    }
    return (
      <>
        {suggestion.groups.map((group) => (
          <AutoSortGroupCard
            excludedIds={excludedIds}
            group={group}
            isDisabled={isApplying}
            key={group.kind}
            label={labels[group.kind] ?? group.folderLabel}
            onLabelChange={(label) =>
              setLabels((current) => ({ ...current, [group.kind]: label }))
            }
            onToggleItem={handleToggleItem}
          />
        ))}
        {suggestion.unsorted.length > 0 ? (
          <section className="flex flex-col gap-2">
            <p className="text-sm font-medium">
              {translate('unsortedTitle', {
                count: suggestion.unsorted.length,
              })}
            </p>
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
              {suggestion.unsorted.map((item) => (
                <AutoSortThumbnail item={item} key={item.id} />
              ))}
            </div>
          </section>
        ) : null}
      </>
    );
  };

  return (
    <>
      <Button
        action="library.auto-sort"
        isLoading={isSuggesting}
        label={
          <>
            <Sparkles /> {translate('action')}
          </>
        }
        onClick={() => {
          void handleOpen();
        }}
        tooltip={translate('tooltip')}
        variant={ButtonVariant.SECONDARY}
      />
      <Dialog
        onOpenChange={(isNextOpen) => {
          if (!isApplying) {
            setIsOpen(isNextOpen);
          }
        }}
        open={isOpen}
      >
        <DialogContent size="xl">
          <DialogHeader>
            <DialogTitle>{translate('title')}</DialogTitle>
            <DialogDescription>{translate('description')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-6">
            {renderBody()}
          </DialogBody>
          <DialogFooter className="items-center sm:justify-between">
            <MetaLine
              items={
                suggestion
                  ? [
                      translate('credits', {
                        credits: suggestion.creditsCharged,
                      }),
                      suggestion.remaining > 0
                        ? translate('remaining', {
                            count: suggestion.remaining,
                          })
                        : null,
                    ]
                  : []
              }
            />
            <div className="flex justify-end gap-2">
              <Button
                isDisabled={isApplying}
                label={translate('cancel')}
                onClick={() => setIsOpen(false)}
                variant={ButtonVariant.GHOST}
              />
              <Button
                action="library.auto-sort.apply"
                isDisabled={!suggestion || isSuggesting || isApplyBlocked}
                isLoading={isApplying}
                label={translate('apply', { count: keptCount })}
                onClick={() => {
                  void handleApply();
                }}
                variant={ButtonVariant.DEFAULT}
              />
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
