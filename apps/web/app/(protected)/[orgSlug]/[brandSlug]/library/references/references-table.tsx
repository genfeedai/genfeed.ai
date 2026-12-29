'use client';
import {
  APP_ROUTES,
  createLibraryBrowserRoute,
} from '@genfeedai/contracts/constants';
import type { BrandCharacterListItem } from '@genfeedai/contracts/interfaces';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { CollectionOverflowAction } from '@props/ui/collection/collection.props';
import type {
  TableColumn,
  TableRowSidebar,
} from '@props/ui/display/table.props';
import CardIcon from '@ui/card/icon/CardIcon';
import SharedCharacterBadge from '@ui/characters/SharedCharacterBadge';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import AppTable from '@ui/display/table/Table';
import { Badge } from '@ui/primitives/badge';
import { EmptyState } from '@ui/primitives/empty-state';
import {
  AtSign,
  FolderOpen,
  Images,
  Merge,
  Pencil,
  Share2,
  Trash2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import ReferenceDetails from '@/features/library/references/ReferenceDetails';
import { useIngredientsById } from '@/hooks/media/use-ingredients-by-id';
import type {
  ReferenceRow,
  ReferencesTableProps,
} from '@/props/characters/library-elements.props';
import { LIBRARY_ELEMENT_KIND_ICONS } from './library-element-kind';
import ReferencePictureStrip, {
  VISIBLE_REFERENCE_PICTURES,
} from './reference-picture-strip';

function isNotGranted(character: BrandCharacterListItem): boolean {
  return !character.isGranted;
}

export default function ReferencesTable({
  canManageCharacter = isNotGranted,
  canManageSharing,
  isFiltered,
  isLoadFailed,
  isLoading,
  onEditElement,
  onManageAvailability,
  onManageReferences,
  onMerge,
  onRemove,
  onRemoveElement,
  onRetry,
  references,
}: ReferencesTableProps) {
  const translate = useTranslations('common.settings.characters');
  const translateReferences = useTranslations('pages.library.references');
  const { href } = useOrgUrl();
  const ingredients = useIngredientsById(
    useMemo(
      () =>
        references.flatMap((reference) => [
          ...(reference.avatarIngredientId
            ? [reference.avatarIngredientId]
            : []),
          ...reference.referenceIngredientIds.slice(
            0,
            VISIBLE_REFERENCE_PICTURES,
          ),
        ]),
      [references],
    ),
  );

  /** How the viewer changes the row's pictures, if they may. */
  const getPictureEditor = useCallback(
    (reference: ReferenceRow) => {
      if (reference.kind !== 'CHARACTER') {
        return onEditElement;
      }
      return canManageCharacter(reference) ? onManageReferences : undefined;
    },
    [canManageCharacter, onEditElement, onManageReferences],
  );

  const renderPictures = useCallback(
    (reference: ReferenceRow) => (
      <ReferencePictureStrip
        ingredients={ingredients}
        onAdd={getPictureEditor(reference)}
        reference={reference}
      />
    ),
    [getPictureEditor, ingredients],
  );

  const renderAvailability = useCallback(
    (reference: ReferenceRow) => {
      if (reference.isGranted) {
        return (
          <Badge icon={<Share2 />}>
            {translate('grants.grantedByBadge', {
              organization: reference.grantedByOrganizationName ?? '',
            })}
          </Badge>
        );
      }
      return reference.isShared ? (
        <SharedCharacterBadge character={reference} />
      ) : (
        <span className="text-muted-foreground">
          {translate('availability.modes.owningBrand.label')}
        </span>
      );
    },
    [translate],
  );

  const columns = useMemo<TableColumn<ReferenceRow>[]>(
    () => [
      {
        header: translate('fields.name'),
        key: 'label',
        render: (reference) => {
          const Icon = LIBRARY_ELEMENT_KIND_ICONS[reference.kind];
          return (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-3">
                {reference.avatarIngredientId ? (
                  <IngredientThumbnail
                    alt={reference.label}
                    className="size-12 rounded object-cover outline-media"
                    ingredient={ingredients.get(reference.avatarIngredientId)}
                    size={48}
                  />
                ) : (
                  <CardIcon
                    as="span"
                    tone="neutral"
                    size="lg"
                    icon={<Icon className="size-4 text-muted-foreground" />}
                  />
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {reference.label}
                  </p>
                  {reference.handle ? (
                    <p className="truncate text-xs text-muted-foreground">
                      @{reference.handle}
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="md:hidden">{renderPictures(reference)}</div>
            </div>
          );
        },
      },
      {
        header: translateReferences('elements.columns.type'),
        key: 'kind',
        render: (reference) => {
          const Icon = LIBRARY_ELEMENT_KIND_ICONS[reference.kind];
          return (
            <Badge icon={<Icon />}>
              {translateReferences(`elements.kinds.${reference.kind}`)}
            </Badge>
          );
        },
      },
      {
        className: 'hidden md:table-cell',
        header: translate('references.column'),
        key: 'references',
        render: renderPictures,
        sortable: false,
      },
      {
        className: 'hidden md:table-cell',
        header: translate('availability.column'),
        key: 'availability',
        render: (reference) => (
          <div className="text-xs">{renderAvailability(reference)}</div>
        ),
      },
    ],
    [
      ingredients,
      renderAvailability,
      renderPictures,
      translate,
      translateReferences,
    ],
  );

  const getElementMenu = (
    element: ReferenceRow,
  ): CollectionOverflowAction[] => [
    {
      icon: <Pencil className="size-4" />,
      id: 'edit',
      label: translateReferences('elements.actions.edit'),
      onSelect: () => onEditElement(element),
    },
    {
      icon: <Trash2 className="size-4" />,
      id: 'remove',
      isDestructive: true,
      label: translateReferences('elements.actions.remove'),
      onSelect: () => onRemoveElement(element),
    },
  ];

  const getCharacterMenu = (
    character: ReferenceRow,
  ): CollectionOverflowAction[] => {
    const canManage = canManageCharacter(character);
    // Changing who a shared character is belongs to owners and admins.
    const canReplace = canManage && (!character.isShared || canManageSharing);
    return [
      ...(canManage
        ? [
            {
              icon: <Images className="size-4" />,
              id: 'pictures',
              label: translate('references.column'),
              onSelect: () => onManageReferences(character),
            },
          ]
        : []),
      ...(canManage && canManageSharing
        ? [
            {
              icon: <Share2 className="size-4" />,
              id: 'availability',
              label: translate('availability.column'),
              onSelect: () => onManageAvailability(character),
            },
          ]
        : []),
      {
        href: href(
          createLibraryBrowserRoute(APP_ROUTES.LIBRARY.ASSETS, {
            characters: [character.id],
          }),
        ),
        icon: <FolderOpen className="size-4" />,
        id: 'library',
        label: translate('list.viewInLibrary'),
      },
      ...(canReplace
        ? [
            {
              icon: <Merge className="size-4" />,
              id: 'merge',
              label: translate('merge.action'),
              onSelect: () => onMerge(character),
            },
            {
              icon: <Trash2 className="size-4" />,
              id: 'remove',
              isDestructive: true,
              label: translate('remove.action'),
              onSelect: () => onRemove(character),
            },
          ]
        : []),
    ];
  };

  const rowSidebar: TableRowSidebar<ReferenceRow> = {
    getId: (reference) => reference.id,
    getTitle: (reference) => reference.label,
    hasOwnTitle: true,
    kind: 'character',
    render: (reference) => {
      const isCharacter = reference.kind === 'CHARACTER';
      const editPictures = getPictureEditor(reference);
      return (
        <ReferenceDetails
          availability={renderAvailability(reference)}
          characterId={isCharacter ? reference.id : undefined}
          coverIngredientId={reference.avatarIngredientId}
          description={isCharacter ? undefined : reference.description}
          handle={reference.handle}
          label={reference.label}
          onManageAvailability={
            isCharacter && canManageSharing && canManageCharacter(reference)
              ? () => onManageAvailability(reference)
              : undefined
          }
          onManageReferences={
            editPictures ? () => editPictures(reference) : undefined
          }
          referenceIngredientIds={reference.referenceIngredientIds}
        />
      );
    },
  };

  return (
    <AppTable<ReferenceRow>
      ariaLabel={translateReferences('title')}
      columns={columns}
      emptyState={
        <EmptyState
          description={
            isFiltered ? undefined : translateReferences('list.empty')
          }
          icon={AtSign}
          title={translateReferences(
            isFiltered ? 'list.noMatches' : 'list.emptyTitle',
          )}
        />
      }
      error={
        isLoadFailed
          ? { onRetry, title: translateReferences('list.loadFailed') }
          : undefined
      }
      getRowKey={(reference) => reference.id}
      isLoading={isLoading}
      items={references}
      renderRowActions={(reference) => (
        <CollectionItemActions
          overflow={
            reference.kind === 'CHARACTER'
              ? getCharacterMenu(reference)
              : getElementMenu(reference)
          }
          overflowLabel={translate('list.actionsFor', {
            name: reference.label,
          })}
        />
      )}
      rowSidebar={rowSidebar}
    />
  );
}
