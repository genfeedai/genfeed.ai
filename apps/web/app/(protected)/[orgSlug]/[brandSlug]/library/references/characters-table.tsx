'use client';
import { ButtonVariant } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createLibraryBrowserRoute,
} from '@genfeedai/contracts/constants';
import type { BrandCharacterListItem } from '@genfeedai/contracts/interfaces';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type {
  TableAction,
  TableColumn,
  TableRowSidebar,
} from '@props/ui/display/table.props';
import CardIcon from '@ui/card/icon/CardIcon';
import SharedCharacterBadge from '@ui/characters/SharedCharacterBadge';
import AppTable from '@ui/display/table/Table';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { FolderOpen, Images, Plus, Share2, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import ReferenceDetails from '@/features/library/references/ReferenceDetails';
import { useIngredientsById } from '@/hooks/media/use-ingredients-by-id';
import type { CharactersTableProps } from '@/props/characters/characters-page.props';

const VISIBLE_REFERENCE_THUMBNAILS = 4;

function isNotGranted(character: BrandCharacterListItem): boolean {
  return !character.isGranted;
}

export default function CharactersTable({
  canManageCharacter = isNotGranted,
  canManageSharing,
  characters,
  isFiltered,
  isLoading,
  onCreate,
  onManageAvailability,
  onManageReferences,
}: CharactersTableProps) {
  const translate = useTranslations('common.settings.characters');
  const { href } = useOrgUrl();
  const ingredients = useIngredientsById(
    useMemo(
      () =>
        characters.flatMap((character) => [
          ...(character.avatarIngredientId
            ? [character.avatarIngredientId]
            : []),
          ...character.referenceIngredientIds.slice(
            0,
            VISIBLE_REFERENCE_THUMBNAILS,
          ),
        ]),
      [characters],
    ),
  );

  const columns = useMemo<TableColumn<BrandCharacterListItem>[]>(
    () => [
      {
        header: translate('fields.name'),
        key: 'label',
        render: (character) => (
          <div className="flex items-center gap-3">
            {character.avatarIngredientId ? (
              <IngredientThumbnail
                alt={character.label}
                className="size-10 rounded object-cover outline-media"
                ingredient={ingredients.get(character.avatarIngredientId)}
                size={40}
              />
            ) : (
              <CardIcon
                as="span"
                tone="neutral"
                size="lg"
                icon={<UserRound className="size-4 text-muted-foreground" />}
              />
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{character.label}</p>
              {character.handle ? (
                <p className="truncate text-xs text-muted-foreground">
                  @{character.handle}
                </p>
              ) : null}
            </div>
          </div>
        ),
      },
      {
        header: translate('references.column'),
        key: 'references',
        render: (character) => {
          const referenceIds = character.referenceIngredientIds;
          if (referenceIds.length === 0) {
            return (
              <span className="text-xs text-muted-foreground">
                {translate('references.empty')}
              </span>
            );
          }
          const hiddenCount =
            referenceIds.length - VISIBLE_REFERENCE_THUMBNAILS;
          return (
            <div className="flex items-center gap-1.5">
              {referenceIds
                .slice(0, VISIBLE_REFERENCE_THUMBNAILS)
                .map((ingredientId, index) => (
                  <IngredientThumbnail
                    alt={translate('references.imageAlt', {
                      name: character.label,
                      position: index + 1,
                    })}
                    className={
                      index === 0
                        ? 'size-8 rounded object-cover outline-media ring-2 ring-primary'
                        : 'size-8 rounded object-cover outline-media'
                    }
                    ingredient={ingredients.get(ingredientId)}
                    key={ingredientId}
                    size={32}
                    title={
                      index === 0 ? translate('references.primary') : undefined
                    }
                  />
                ))}
              {hiddenCount > 0 ? (
                <span className="text-xs text-muted-foreground">
                  {translate('references.more', { count: hiddenCount })}
                </span>
              ) : null}
            </div>
          );
        },
      },
      {
        header: translate('availability.column'),
        key: 'availability',
        render: (character) => (
          <div className="flex flex-wrap items-center gap-2">
            {character.isGranted ? (
              <Badge icon={<Share2 />}>
                {translate('grants.grantedByBadge', {
                  organization: character.grantedByOrganizationName ?? '',
                })}
              </Badge>
            ) : character.isShared ? (
              <SharedCharacterBadge character={character} />
            ) : (
              <span className="text-xs text-muted-foreground">
                {translate('availability.modes.owningBrand.label')}
              </span>
            )}
          </div>
        ),
      },
    ],
    [ingredients, translate],
  );

  const actions = useMemo<TableAction<BrandCharacterListItem>[]>(
    () => [
      {
        icon: <Images />,
        isVisible: canManageCharacter,
        onClick: onManageReferences,
        ariaLabel: (character) =>
          translate('references.manageFor', { name: character.label }),
        tooltip: translate('references.column'),
      },
      {
        icon: <Share2 />,
        isVisible: (character) =>
          canManageSharing && canManageCharacter(character),
        onClick: onManageAvailability,
        ariaLabel: (character) =>
          translate('availability.manageFor', { name: character.label }),
        tooltip: translate('availability.column'),
      },
      {
        href: (character) =>
          href(
            createLibraryBrowserRoute(APP_ROUTES.LIBRARY.ASSETS, {
              characters: [character.id],
            }),
          ),
        icon: <FolderOpen />,
        ariaLabel: (character) =>
          translate('list.viewInLibraryFor', { name: character.label }),
        tooltip: translate('list.libraryColumn'),
      },
    ],
    [
      canManageCharacter,
      canManageSharing,
      href,
      onManageAvailability,
      onManageReferences,
      translate,
    ],
  );

  const renderAvailability = (character: BrandCharacterListItem) =>
    character.isGranted ? (
      <Badge icon={<Share2 />}>
        {translate('grants.grantedByBadge', {
          organization: character.grantedByOrganizationName ?? '',
        })}
      </Badge>
    ) : character.isShared ? (
      <SharedCharacterBadge character={character} />
    ) : (
      translate('availability.modes.owningBrand.label')
    );

  const rowSidebar: TableRowSidebar<BrandCharacterListItem> = {
    getId: (character) => character.id,
    getTitle: (character) => character.label,
    hasOwnTitle: true,
    kind: 'character',
    render: (character) => {
      const canManage = canManageCharacter(character);
      return (
        <ReferenceDetails
          availability={renderAvailability(character)}
          characterId={character.id}
          coverIngredientId={character.avatarIngredientId}
          handle={character.handle}
          label={character.label}
          onManageAvailability={
            canManage && canManageSharing
              ? () => onManageAvailability(character)
              : undefined
          }
          onManageReferences={
            canManage ? () => onManageReferences(character) : undefined
          }
          referenceIngredientIds={character.referenceIngredientIds}
        />
      );
    },
  };

  return (
    <AppTable<BrandCharacterListItem>
      actions={actions}
      ariaLabel={translate('list.title')}
      columns={columns}
      emptyState={
        <EmptyState
          icon={UserRound}
          title={translate(isFiltered ? 'noMatches' : 'emptyTitle')}
          description={onCreate ? translate('empty') : undefined}
          actions={
            onCreate ? (
              <Button
                onClick={onCreate}
                variant={ButtonVariant.DEFAULT}
                withWrapper={false}
              >
                <Plus /> {translate('create.title')}
              </Button>
            ) : undefined
          }
        />
      }
      getRowKey={(character) => character.id}
      isLoading={isLoading}
      items={characters}
      rowSidebar={rowSidebar}
    />
  );
}
