'use client';

import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import type {
  FolderTreeNode,
  IFolder,
  IIngredient,
} from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import DropZoneFolder from '@ui/drag-drop/zone-folder/DropZoneFolder';
import Loading from '@ui/loading/default/Loading';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { Text } from '@ui/typography/text';
import { ChevronRight, Folder, Pencil, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type FormEvent, memo, useMemo, useState } from 'react';
import type { FoldersSidebarProps } from '@/props/content/folders-sidebar.props';
import { buildFolderTree, getFolderAncestorIds } from './folder-tree.util';

/** Indent per nesting level, in pixels, applied to the row rather than the label. */
const FOLDER_DEPTH_INDENT = 14;

const FOLDER_ROW_CLASS_NAME =
  'group flex h-8 w-full min-w-0 flex-1 !rounded !border-transparent !px-2.5 !py-1.5 text-left text-foreground/80 hover:!bg-foreground/5 hover:text-foreground';

function FoldersSidebar({
  folders,
  selectedFolderId,
  onSelectFolder,
  onDropIngredient,
  onCreateFolder,
  onRenameFolder,
  isLoading = false,
  variant = 'panel',
}: FoldersSidebarProps) {
  const translate = useTranslations('ui.foldersSidebar');
  const [renameTarget, setRenameTarget] = useState<IFolder | null>(null);
  const [renameLabel, setRenameLabel] = useState('');
  const [isRenaming, setIsRenaming] = useState(false);

  const trimmedRenameLabel = renameLabel.trim();
  const canSaveRename =
    Boolean(renameTarget) &&
    Boolean(trimmedRenameLabel) &&
    trimmedRenameLabel !== renameTarget?.label.trim() &&
    !isRenaming;

  const handleRenameSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!renameTarget || !onRenameFolder || !canSaveRename) {
      return;
    }

    setIsRenaming(true);
    try {
      await onRenameFolder(renameTarget, trimmedRenameLabel);
      setRenameTarget(null);
    } catch {
      // Caller reports the failure; keep the dialog open so the user keeps their input.
    } finally {
      setIsRenaming(false);
    }
  };
  const folderTree = useMemo(() => buildFolderTree(folders), [folders]);
  /**
   * The branch holding the current folder is always open — you cannot be
   * looking at a folder the sidebar has hidden. Everything else starts closed,
   * so a deep tree opens on demand rather than flooding the rail.
   */
  const selectedAncestorIds = useMemo(
    () => getFolderAncestorIds(folders, selectedFolderId),
    [folders, selectedFolderId],
  );
  const [openFolderIds, setOpenFolderIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );

  const getIsFolderOpen = (folderId: string): boolean =>
    openFolderIds.has(folderId) || selectedAncestorIds.has(folderId);

  const toggleFolder = (folderId: string): void => {
    setOpenFolderIds((current) => {
      const next = new Set(current);

      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }

      return next;
    });
  };

  const renderFolderRow = (folder: IFolder | null, hasDisclosure = false) => {
    const isSelected = folder
      ? selectedFolderId === folder.id
      : !selectedFolderId;

    return (
      <DropZoneFolder
        folder={folder}
        onDrop={(ingredient: IIngredient) =>
          onDropIngredient?.(ingredient, folder)
        }
        onClick={() => onSelectFolder?.(folder)}
        className={cn(
          FOLDER_ROW_CLASS_NAME,
          folder && onRenameFolder && '!pr-8',
          isSelected && '!bg-foreground/5 text-foreground',
        )}
        isSelected={isSelected}
      >
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={cn(
              'flex size-5 shrink-0 items-center justify-center transition-colors duration-200',
              isSelected
                ? 'text-foreground'
                : 'text-muted-foreground group-hover:text-foreground/80',
            )}
          >
            {hasDisclosure ? null : <Folder className="size-4" />}
          </span>
          <span
            className={cn(
              'truncate text-sm font-medium tracking-normal',
              isSelected && 'font-semibold',
            )}
          >
            {folder ? folder.label : translate('allAssets')}
          </span>
        </div>
      </DropZoneFolder>
    );
  };

  const renderFolderNode = (node: FolderTreeNode) => {
    const { children, depth, folder } = node;
    const hasChildren = children.length > 0;
    const isOpen = getIsFolderOpen(folder.id);

    return (
      <div className="flex flex-col gap-px" key={folder.id}>
        <div
          className="group relative flex items-center"
          style={{ paddingLeft: depth * FOLDER_DEPTH_INDENT }}
        >
          {hasChildren ? (
            <Button
              aria-expanded={isOpen}
              ariaLabel={
                isOpen
                  ? translate('collapse', { label: folder.label })
                  : translate('expand', { label: folder.label })
              }
              className="absolute top-1.5 z-10 size-5 shrink-0 p-0 hover:bg-foreground/5"
              onClick={() => toggleFolder(folder.id)}
              size={ButtonSize.ICON}
              textTransform="none"
              variant={ButtonVariant.GHOST}
              withWrapper={false}
              style={{ left: depth * FOLDER_DEPTH_INDENT + 10 }}
            >
              <ChevronRight
                aria-hidden
                className={cn(
                  'size-3.5 transition-transform duration-150',
                  isOpen && 'rotate-90',
                )}
              />
            </Button>
          ) : null}
          {renderFolderRow(folder, hasChildren)}
          {onRenameFolder ? (
            <CollectionItemActions
              className={cn(
                'absolute right-1 top-1/2 -translate-y-1/2',
                hoverRevealClassName(),
              )}
              overflow={[
                {
                  icon: <Pencil className="size-4" />,
                  id: 'rename',
                  label: translate('rename'),
                  onSelect: () => {
                    setRenameLabel(folder.label);
                    setRenameTarget(folder);
                  },
                },
              ]}
              overflowLabel={translate('actionsFor', { label: folder.label })}
            />
          ) : null}
        </div>

        {hasChildren && isOpen ? children.map(renderFolderNode) : null}
      </div>
    );
  };

  if (variant === 'navigation') {
    return (
      <div className="mt-3">
        <div className="mb-1 flex items-center justify-between gap-1 px-1">
          <Text variant="eyebrow">{translate('title')}</Text>
          {onCreateFolder ? (
            <Button
              ariaLabel={translate('newFolder')}
              className="shrink-0"
              onClick={onCreateFolder}
              size={ButtonSize.MICRO}
              textTransform="none"
              // Right — sidebar is a left rail; bottom dumps the tooltip onto
              // the folder list and collides with "All assets".
              tooltip={translate('newFolder')}
              tooltipPosition="right"
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            >
              <Plus className="size-3.5" aria-hidden />
            </Button>
          ) : null}
        </div>

        <div className="flex flex-col gap-px">
          {renderFolderRow(null)}

          {isLoading ? (
            <Loading
              className="py-4"
              layout="block"
              size={ComponentSize.SM}
              tone="current"
            />
          ) : (
            folderTree.map(renderFolderNode)
          )}
        </div>

        <Dialog
          open={renameTarget !== null}
          onOpenChange={(open) => {
            if (!open && !isRenaming) {
              setRenameTarget(null);
            }
          }}
        >
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{translate('renameFolder')}</DialogTitle>
            </DialogHeader>
            <Form
              className="min-h-0 flex-1"
              onSubmit={(event) => void handleRenameSubmit(event)}
            >
              <DialogBody className="flex flex-col gap-4">
                <Field label={translate('folderName')}>
                  <Input
                    aria-label={translate('folderName')}
                    autoFocus
                    disabled={isRenaming}
                    maxLength={120}
                    onChange={(event) => setRenameLabel(event.target.value)}
                    value={renameLabel}
                  />
                </Field>
              </DialogBody>
              <DialogFooter>
                <Button
                  isDisabled={isRenaming}
                  onClick={() => setRenameTarget(null)}
                  textTransform="none"
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                >
                  {translate('cancel')}
                </Button>
                <Button
                  isDisabled={!canSaveRename}
                  isLoading={isRenaming}
                  textTransform="none"
                  type="submit"
                  withWrapper={false}
                >
                  {translate('save')}
                </Button>
              </DialogFooter>
            </Form>
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  return (
    <div className="w-full space-y-3">
      <div className="px-1">
        <div>
          <Text as="div" variant="eyebrow">
            {translate('title')}
          </Text>
          <div className="mt-1 text-sm font-medium text-foreground">
            {translate('organizeReusableAssets')}
          </div>
        </div>
      </div>

      {onCreateFolder && (
        <Button
          variant={ButtonVariant.SECONDARY}
          className="w-full justify-center"
          onClick={onCreateFolder}
          textTransform="none"
          withWrapper={false}
        >
          <Plus className="size-4 shrink-0" aria-hidden />
          {translate('newFolder')}
        </Button>
      )}

      <DropZoneFolder
        folder={null}
        onDrop={(ingredient: IIngredient) =>
          onDropIngredient?.(ingredient, null)
        }
        onClick={() => onSelectFolder?.(null)}
        className={cn(
          'mb-2 flex h-10 w-full items-center border-border bg-tertiary px-3 py-0 text-muted-foreground hover:border-border-strong hover:bg-hover',
          !selectedFolderId && 'border-border-strong bg-hover text-foreground',
        )}
        isSelected={!selectedFolderId}
      />

      {isLoading ? (
        <Loading
          className="py-8"
          layout="block"
          size={ComponentSize.MD}
          tone="current"
        />
      ) : (
        folders.map((folder) => (
          <DropZoneFolder
            key={folder.id}
            folder={folder}
            onDrop={(ingredient: IIngredient) =>
              onDropIngredient?.(ingredient, folder)
            }
            onClick={() => onSelectFolder?.(folder)}
            className={cn(
              'flex h-10 w-full items-center border-border bg-transparent px-3 py-0 text-muted-foreground hover:border-border-strong hover:bg-hover',
              selectedFolderId === folder.id &&
                'border-border-strong bg-hover text-foreground',
            )}
            isSelected={selectedFolderId === folder.id}
          />
        ))
      )}
    </div>
  );
}

export default memo(FoldersSidebar);
