'use client';

import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import {
  ButtonSize,
  ButtonVariant,
  CardEmptySize,
  TagScope,
} from '@genfeedai/contracts';
import type { ITag } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { TagsService } from '@genfeedai/services/content/tags.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import Loading from '@ui/loading/default/Loading';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { EditableText } from '@ui/primitives/editable-text';
import { EmptyState } from '@ui/primitives/empty-state';
import { Input } from '@ui/primitives/input';
import {
  Popover,
  PopoverPanelContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import LibraryTagChip from '@/components/tags/library-tag-picker/LibraryTagChip';
import { dispatchLibraryTagUpdate } from '@/components/tags/library-tag-picker/library-asset-tags-event';
import TagColorPicker from '@/components/tags/library-tag-picker/TagColorPicker';
import { useLibraryTags } from '@/components/tags/library-tag-picker/use-library-tags';
import { dispatchLibraryAssetsRefresh } from '@/features/ingredients/hooks/library-assets-refresh';
import type { LibraryTagManagerDialogProps } from '@/features/library/props/library-tag-manager-dialog.props';

type CreatableScope = TagScope.BRAND | TagScope.ORGANIZATION;

/** `onUpdate` already logged and notified; the rejection only lets inline editors revert. */
function ignoreReportedFailure(): void {}

function TagManagerRow({
  onDelete,
  onUpdate,
  tag,
}: {
  onDelete: (tag: ITag) => Promise<void>;
  onUpdate: (
    tag: ITag,
    changes: Partial<Pick<ITag, 'backgroundColor' | 'label' | 'textColor'>>,
  ) => Promise<void>;
  tag: ITag;
}) {
  const translate = useTranslations('pages.library.tags');
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  // Legacy default tags have no owner and are read-only everywhere.
  const isReadOnly = tag.scope === TagScope.GLOBAL;

  return (
    <li className="flex items-center gap-2 py-1.5">
      <div className="min-w-0 flex-1">
        {isReadOnly ? (
          <LibraryTagChip tag={tag} />
        ) : (
          <EditableText
            ariaLabel={translate('renameTag', { label: tag.label })}
            isRequired
            maxLength={80}
            onSave={(label) => onUpdate(tag, { label })}
            value={tag.label}
          />
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Badge variant="outline">
          {tag.scope === TagScope.ORGANIZATION
            ? translate('scopeOrganization')
            : tag.scope === TagScope.GLOBAL
              ? translate('scopeDefault')
              : translate('scopeBrand')}
        </Badge>
        {typeof tag.assetCount === 'number' ? (
          <Badge variant="secondary">{tag.assetCount}</Badge>
        ) : null}
      </div>
      {isReadOnly ? (
        <div className="flex w-24 shrink-0 justify-end">
          <Badge variant="secondary">{translate('readOnly')}</Badge>
        </div>
      ) : (
        <>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                ariaLabel={translate('tagColor', { label: tag.label })}
                className="size-6 shrink-0 rounded-full border border-foreground/20"
                style={{
                  backgroundColor: tag.backgroundColor || undefined,
                }}
                type="button"
                variant={ButtonVariant.UNSTYLED}
                withWrapper={false}
              />
            </PopoverTrigger>
            <PopoverPanelContent className="w-auto p-2">
              <TagColorPicker
                className="max-w-48"
                onChange={(swatch) => {
                  void onUpdate(tag, {
                    backgroundColor: swatch.backgroundColor,
                    textColor: swatch.textColor,
                  }).catch(ignoreReportedFailure);
                }}
                value={tag.backgroundColor}
              />
            </PopoverPanelContent>
          </Popover>
          <Button
            ariaLabel={
              isConfirmingDelete
                ? translate('confirmDelete', { label: tag.label })
                : translate('deleteTag', { label: tag.label })
            }
            icon={<Trash2 className="size-4" />}
            label={isConfirmingDelete ? translate('confirm') : undefined}
            onClick={() => {
              if (isConfirmingDelete) {
                void onDelete(tag);
              } else {
                setIsConfirmingDelete(true);
              }
            }}
            onBlur={() => setIsConfirmingDelete(false)}
            size={ButtonSize.SM}
            variant={
              isConfirmingDelete
                ? ButtonVariant.DESTRUCTIVE
                : ButtonVariant.GHOST
            }
            withWrapper={false}
          />
        </>
      )}
    </li>
  );
}

/**
 * Rename, recolor, delete and create tags for the active brand. Organization
 * wide tags are shared by every brand, so changing them needs an owner or
 * admin; the API refuses anyone else and this says so. Legacy default tags are
 * listed read-only. Deleting a tag removes it from every asset and keeps the
 * assets.
 */
export default function LibraryTagManagerDialog({
  isOpen,
  onOpenChange,
  returnFocusRef,
}: LibraryTagManagerDialogProps) {
  const translate = useTranslations('pages.library.tags');
  const { brandId } = useBrand();
  const { createTag, isLoading, refresh, tags } = useLibraryTags({
    brandId: brandId || undefined,
  });
  const getTagsService = useAuthedService((token: string) =>
    TagsService.getInstance(token),
  );
  const [newLabel, setNewLabel] = useState('');
  const [newScope, setNewScope] = useState<CreatableScope>(TagScope.BRAND);
  const [isCreating, setIsCreating] = useState(false);

  const handleUpdate = async (
    tag: ITag,
    changes: Partial<Pick<ITag, 'backgroundColor' | 'label' | 'textColor'>>,
  ): Promise<void> => {
    try {
      const service = await getTagsService();
      await service.patch(tag.id, changes);
      await refresh();
      dispatchLibraryTagUpdate({ id: tag.id, ...changes });
    } catch (error: unknown) {
      logger.error('Failed to update Library tag', error);
      NotificationsService.getInstance().error(translate('manageFailed'));
      throw error;
    }
  };

  const handleDelete = async (tag: ITag): Promise<void> => {
    try {
      const service = await getTagsService();
      await service.removeTag(tag.id);
      await refresh();
      dispatchLibraryAssetsRefresh({
        isListRefresh: false,
        change: { kind: 'tagDeleted', tagId: tag.id },
      });
      NotificationsService.getInstance().success(
        translate('deleted', { label: tag.label }),
      );
    } catch (error: unknown) {
      logger.error('Failed to delete Library tag', error);
      NotificationsService.getInstance().error(translate('manageFailed'));
    }
  };

  const handleCreate = async (): Promise<void> => {
    const label = newLabel.trim();
    if (!label) {
      return;
    }

    setIsCreating(true);
    try {
      await createTag(label, newScope);
      setNewLabel('');
    } catch (error: unknown) {
      logger.error('Failed to create Library tag', error);
      NotificationsService.getInstance().error(
        newScope === TagScope.ORGANIZATION
          ? translate('organizationTagDenied')
          : translate('createFailed'),
      );
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <Dialog onOpenChange={onOpenChange} open={isOpen}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          const trigger = returnFocusRef?.current;
          if (!trigger) {
            return;
          }
          event.preventDefault();
          trigger.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{translate('manageTags')}</DialogTitle>
          <DialogDescription>
            {translate('manageDescription')}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4">
          <div className="flex items-center gap-2">
            <Input
              aria-label={translate('newTagLabel')}
              className="min-w-0 flex-1"
              maxLength={80}
              onChange={(event) => setNewLabel(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  void handleCreate();
                }
              }}
              placeholder={translate('newTagPlaceholder')}
              value={newLabel}
            />
            <Select
              onValueChange={(value) =>
                setNewScope(
                  value === TagScope.ORGANIZATION
                    ? TagScope.ORGANIZATION
                    : TagScope.BRAND,
                )
              }
              value={newScope}
            >
              <SelectTrigger
                aria-label={translate('newTagScope')}
                className="w-36"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={TagScope.BRAND}>
                  {translate('scopeThisBrand')}
                </SelectItem>
                <SelectItem value={TagScope.ORGANIZATION}>
                  {translate('scopeOrganization')}
                </SelectItem>
              </SelectContent>
            </Select>
            <Button
              isDisabled={!newLabel.trim()}
              isLoading={isCreating}
              label={translate('createButton')}
              onClick={() => {
                void handleCreate();
              }}
              variant={ButtonVariant.DEFAULT}
            />
          </div>

          {isLoading ? (
            <Loading isFullSize={false} message={translate('loading')} />
          ) : tags.length === 0 ? (
            <EmptyState
              size={CardEmptySize.SM}
              title={translate('emptyGuidance')}
            />
          ) : (
            <ul className="divide-y divide-foreground/5">
              {tags.map((tag) => (
                <TagManagerRow
                  key={tag.id}
                  onDelete={handleDelete}
                  onUpdate={handleUpdate}
                  tag={tag}
                />
              ))}
            </ul>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
