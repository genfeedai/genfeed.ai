'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { LIBRARY_BULK_TAG_LIMIT } from '@genfeedai/contracts/constants';
import type {
  FolderTreeNode,
  IFolder,
  IIngredient,
} from '@genfeedai/contracts/interfaces';
import { NotificationsService } from '@services/core/notifications.service';
import { Button } from '@ui/primitives/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@ui/primitives/command';
import {
  Popover,
  PopoverPanelContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import { Check, Folder, FolderInput } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { buildFolderTree } from '@/components/folders/sidebar/folder-tree.util';
import { useLibraryFolderMove } from '@/features/library/hooks/use-library-folder-move';
import { useLibraryFolders } from '@/features/library/hooks/use-library-folders';

/** Indent per nesting level, in pixels. */
const FOLDER_DEPTH_INDENT = 14;

function flattenFolderTree(nodes: FolderTreeNode[]): FolderTreeNode[] {
  return nodes.flatMap((node) => [node, ...flattenFolderTree(node.children)]);
}

/** The folder every selected asset is already in, if there is one. */
function getSharedFolderId(
  selectedIngredients: readonly IIngredient[],
): string | null | undefined {
  const folderIds = new Set(
    selectedIngredients.map((ingredient) => {
      const folder = ingredient.folder as IFolder | string | null | undefined;
      return (typeof folder === 'string' ? folder : folder?.id) ?? null;
    }),
  );

  return folderIds.size === 1 ? [...folderIds][0] : undefined;
}

/**
 * Move every selected asset into one folder, or back to All assets, from the
 * same bar as tagging and downloading. Clears the selection once they moved.
 */
export default function SelectionMoveAction({
  onMoved,
  selectedIngredients,
}: {
  onMoved?: () => void;
  selectedIngredients: readonly IIngredient[];
}) {
  const translate = useTranslations('pages.library.folders');
  const [isOpen, setIsOpen] = useState(false);
  const { folders, isLoading } = useLibraryFolders();
  const { isMoving, moveToFolder } = useLibraryFolderMove();

  const count = selectedIngredients.length;
  const isOverLimit = count > LIBRARY_BULK_TAG_LIMIT;
  const nodes = useMemo(
    () => flattenFolderTree(buildFolderTree(folders)),
    [folders],
  );
  const sharedFolderId = useMemo(
    () => getSharedFolderId(selectedIngredients),
    [selectedIngredients],
  );

  const handleSelect = async (folder: IFolder | null): Promise<void> => {
    setIsOpen(false);
    const outcome = await moveToFolder(
      selectedIngredients.map((ingredient) => ingredient.id),
      folder,
    );
    const destination = folder?.label ?? translate('allAssets');
    if (outcome.failed > 0) {
      NotificationsService.getInstance().error(
        translate('moveFailed', { destination, ...outcome }),
      );
    } else {
      NotificationsService.getInstance().success(
        translate('moved', { count: outcome.moved, destination }),
      );
    }
    if (outcome.moved > 0) {
      onMoved?.();
    }
  };

  return (
    <Popover onOpenChange={setIsOpen} open={isOpen}>
      <PopoverTrigger asChild>
        <Button
          isDisabled={isOverLimit || count === 0}
          isLoading={isMoving}
          label={
            <>
              <FolderInput /> {translate('moveAction')}
            </>
          }
          tooltip={
            isOverLimit
              ? translate('overLimit', { limit: LIBRARY_BULK_TAG_LIMIT })
              : translate('moveSelected', { count })
          }
          variant={ButtonVariant.SECONDARY}
        />
      </PopoverTrigger>
      <PopoverPanelContent className="w-72 p-0">
        <Command className="bg-transparent">
          <CommandInput
            aria-label={translate('searchLabel')}
            placeholder={translate('searchPlaceholder')}
          />
          <CommandList>
            {isLoading ? (
              <div
                className="px-3 py-4 text-sm text-foreground/60"
                role="status"
              >
                {translate('loading')}
              </div>
            ) : (
              <>
                <CommandEmpty>{translate('noMatch')}</CommandEmpty>
                <CommandGroup>
                  <CommandItem
                    disabled={isMoving}
                    onSelect={() => {
                      void handleSelect(null);
                    }}
                    value={`${translate('allAssets')} __all__`}
                  >
                    <span
                      aria-hidden="true"
                      className="flex size-4 shrink-0 items-center justify-center"
                    >
                      {sharedFolderId === null ? (
                        <Check className="size-4" />
                      ) : null}
                    </span>
                    <span className="truncate">{translate('allAssets')}</span>
                  </CommandItem>
                  {nodes.map(({ depth, folder }) => (
                    <CommandItem
                      disabled={isMoving}
                      key={folder.id}
                      keywords={[folder.label]}
                      onSelect={() => {
                        void handleSelect(folder);
                      }}
                      style={{ paddingLeft: 8 + depth * FOLDER_DEPTH_INDENT }}
                      value={`${folder.label} ${folder.id}`}
                    >
                      <span
                        aria-hidden="true"
                        className="flex size-4 shrink-0 items-center justify-center"
                      >
                        {sharedFolderId === folder.id ? (
                          <Check className="size-4" />
                        ) : null}
                      </span>
                      <Folder
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                      <span className="truncate">{folder.label}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </PopoverPanelContent>
    </Popover>
  );
}
