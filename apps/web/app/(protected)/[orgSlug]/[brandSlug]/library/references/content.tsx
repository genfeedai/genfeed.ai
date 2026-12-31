'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  ButtonVariant,
  LIBRARY_ELEMENT_KINDS,
  type LibraryElementKind,
  PageScope,
} from '@genfeedai/contracts';
import { ELEMENT_SOURCE_PARAM } from '@genfeedai/contracts/constants';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import Card from '@ui/card/Card';
import SearchField from '@ui/content/search-field/SearchField';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Button } from '@ui/primitives/button';
import { Plus } from 'lucide-react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactElement, useRef, useState } from 'react';
import type { CharacterLifecycleSession } from '@/props/characters/characters-page.props';
import type {
  ElementDialogSession,
  ReferenceRow,
} from '@/props/characters/library-elements.props';

import CharacterAvailabilityDialog from './character-availability-dialog';
import CharacterCreateDialog from './character-create-dialog';
import CharacterReferencesDialog from './character-references-dialog';
import ElementDialog from './element-dialog';
import ReferencesTable from './references-table';
import { useCharactersPage } from './use-characters-page';
import { useLibraryElements } from './use-library-elements';
import { useReferencesList } from './use-references-list';

const CharacterDeleteDialog = dynamic(
  () => import('./character-delete-dialog'),
  { ssr: false },
);
const CharacterMergeDialog = dynamic(() => import('./character-merge-dialog'), {
  ssr: false,
});

const LEADING_AT = /^@/;

export default function LibraryCharactersPage({
  scope = PageScope.BRAND,
}: {
  scope?: PageScope.BRAND | PageScope.ORGANIZATION;
}): ReactElement {
  const isOrganizationScope = scope === PageScope.ORGANIZATION;
  const translate = useTranslations('common.settings.characters');
  const translateReferences = useTranslations('pages.library.references');
  const translateTotal = useTranslations('ui.listTotals');
  const translateElements = useTranslations(
    'pages.library.references.elements',
  );
  const { brandId } = useBrand();
  const { replace } = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const latestSearchParams = useRef(searchParams);
  latestSearchParams.current = searchParams;
  const [referencesCharacterId, setReferencesCharacterId] = useState<
    string | null
  >(null);
  const [lifecycle, setLifecycle] = useState<CharacterLifecycleSession>();
  const [search, setSearch] = useState('');
  const [kinds, setKinds] = useState<LibraryElementKind[]>([]);
  const [elementDialog, setElementDialog] = useState<ElementDialogSession>();
  const elementSessions = useRef(0);
  const appliedSearch = search.trim().replace(LEADING_AT, '');
  const elementControls = useLibraryElements();
  const list = useReferencesList(scope, kinds, appliedSearch);
  const {
    applyReferences,
    approve,
    approveCandidate,
    availabilityControls,
    brands,
    candidate,
    canManageCharacter,
    canManageSharing,
    create,
    createCharacter,
    discardCandidate,
    generateSheet,
    isCreateDialogOpen,
    isCreating,
    isGenerating,
    openCreateDialog,
    refreshCharacters,
    setIsCreateDialogOpen,
    step,
  } = useCharactersPage(scope);

  // A new search or type can leave the URL past the last page of its results.
  const changeSearch = (value: string) => {
    setSearch(value);
    list.resetPage();
  };
  const changeKinds = (nextKinds: LibraryElementKind[]) => {
    setKinds(nextKinds);
    list.resetPage();
  };
  const typeFacets: FilterMenuFacet[] = [
    {
      key: 'type',
      label: translateElements('filters.type'),
      onChange: (values) =>
        changeKinds(
          LIBRARY_ELEMENT_KINDS.filter((kind) => values.includes(kind)),
        ),
      options: LIBRARY_ELEMENT_KINDS.map((kind) => ({
        label: translateElements(`kinds.${kind}`),
        value: kind,
      })),
      selection: 'multiple',
      values: kinds,
    },
  ];
  const openElementDialog = (element?: ReferenceRow) => {
    elementSessions.current += 1;
    setElementDialog({ element, id: elementSessions.current });
  };
  // A save that settles late closes only the dialog it was started from.
  const closeElementDialog = (sessionId: number) =>
    setElementDialog((current) =>
      current?.id === sessionId ? undefined : current,
    );

  // "Create element" on a Library image opens this page with the image's id.
  const sourceIngredientId = isOrganizationScope
    ? null
    : searchParams.get(ELEMENT_SOURCE_PARAM);
  const closeSourceDialog = () => {
    const params = new URLSearchParams(latestSearchParams.current);
    // A save that settles late must not close the dialog of another image.
    if (params.get(ELEMENT_SOURCE_PARAM) !== sourceIngredientId) {
      return;
    }
    params.delete(ELEMENT_SOURCE_PARAM);
    const rest = params.toString();
    replace(rest ? `${pathname}?${rest}` : pathname, { scroll: false });
  };

  const removeElement = async (element: ReferenceRow) => {
    if (await elementControls.remove(element)) {
      list.leaveEmptiedPage();
    }
  };

  // The character is merged away or deleted, so its row is gone.
  const finishLifecycle = () => {
    setLifecycle(undefined);
    list.leaveEmptiedPage();
    void refreshCharacters();
  };

  const referencesCharacter = list.references.find(
    (character) => character.id === referencesCharacterId,
  );

  if (!isOrganizationScope && !brandId) {
    return (
      <Container label={translateReferences('title')}>
        <Card>
          <p className="text-sm text-muted-foreground">
            {translate('errors.brandUnavailable')}
          </p>
        </Card>
      </Container>
    );
  }

  return (
    <>
      <Container
        label={translateReferences('title')}
        leading={
          <SearchField
            ariaLabel={translateElements('filters.searchLabel')}
            onSearch={changeSearch}
            placeholder={translateElements('filters.searchPlaceholder')}
            value={search}
          >
            {/* The organization page lists characters only. */}
            {isOrganizationScope ? null : (
              <FilterMenu
                clearLabel={translateElements('filters.clear')}
                facets={typeFacets}
                isAttached
                label={translateElements('filters.type')}
                onClear={() => changeKinds([])}
              />
            )}
          </SearchField>
        }
        right={
          isOrganizationScope ? undefined : (
            <SubbarControls
              primaryAction={
                <Button
                  onClick={() => openElementDialog()}
                  variant={ButtonVariant.DEFAULT}
                  withWrapper={false}
                >
                  <Plus /> {translateElements('create.title')}
                </Button>
              }
              secondaryActions={
                <Button
                  onClick={openCreateDialog}
                  variant={ButtonVariant.SECONDARY}
                  withWrapper={false}
                >
                  <Plus /> {translate('create.title')}
                </Button>
              }
            />
          )
        }
      >
        <div className="flex flex-col gap-3">
          <ReferencesTable
            canManageCharacter={canManageCharacter}
            canManageSharing={canManageSharing}
            isFiltered={Boolean(appliedSearch) || kinds.length > 0}
            isLoadFailed={list.isLoadFailed}
            isLoading={list.isLoading}
            onEditElement={openElementDialog}
            onManageAvailability={availabilityControls.open}
            onManageReferences={(character) =>
              setReferencesCharacterId(character.id)
            }
            onMerge={(character) =>
              setLifecycle({ action: 'merge', character })
            }
            onRemove={(character) =>
              setLifecycle({ action: 'remove', character })
            }
            onRemoveElement={removeElement}
            onRetry={list.retry}
            references={list.references}
          />
          {list.references.length > 0 ? (
            <AutoPagination
              showTotal
              totalLabel={translateTotal('references', {
                count: list.pageTotals.totalDocs,
              })}
              totals={list.pageTotals}
            />
          ) : null}
        </div>
      </Container>

      {elementDialog ? (
        <ElementDialog
          element={elementDialog.element}
          isBusy={elementControls.isBusy}
          key={elementDialog.id}
          onClose={() => closeElementDialog(elementDialog.id)}
          onCreate={elementControls.create}
          onUpdate={elementControls.update}
        />
      ) : null}

      {sourceIngredientId ? (
        <ElementDialog
          isBusy={elementControls.isBusy}
          key={sourceIngredientId}
          onClose={closeSourceDialog}
          onCreate={elementControls.create}
          onUpdate={elementControls.update}
          sourceIngredientId={sourceIngredientId}
        />
      ) : null}

      <CharacterAvailabilityDialog
        brands={brands}
        controls={availabilityControls}
      />

      {referencesCharacter ? (
        <CharacterReferencesDialog
          character={referencesCharacter}
          onChanged={(references) =>
            applyReferences(referencesCharacter.id, references)
          }
          onClose={() => setReferencesCharacterId(null)}
        />
      ) : null}

      {lifecycle?.action === 'merge' ? (
        <CharacterMergeDialog
          canMergeInto={(target) =>
            canManageCharacter(target) && (!target.isShared || canManageSharing)
          }
          character={lifecycle.character}
          isOrganizationScope={isOrganizationScope}
          onClose={() => setLifecycle(undefined)}
          onMerged={finishLifecycle}
        />
      ) : null}

      {lifecycle?.action === 'remove' ? (
        <CharacterDeleteDialog
          character={lifecycle.character}
          onClose={() => setLifecycle(undefined)}
          onDeleted={finishLifecycle}
          onMergeInstead={() =>
            setLifecycle({ action: 'merge', character: lifecycle.character })
          }
        />
      ) : null}

      {isOrganizationScope ? null : (
        <CharacterCreateDialog
          approve={approve}
          approveCandidate={approveCandidate}
          brandId={brandId}
          brands={brands}
          canManageSharing={canManageSharing}
          candidate={candidate}
          create={create}
          createCharacter={createCharacter}
          discardCandidate={discardCandidate}
          generateSheet={generateSheet}
          isCreating={isCreating}
          isGenerating={isGenerating}
          isOpen={isCreateDialogOpen}
          onOpenChange={setIsCreateDialogOpen}
          step={step}
        />
      )}
    </>
  );
}
