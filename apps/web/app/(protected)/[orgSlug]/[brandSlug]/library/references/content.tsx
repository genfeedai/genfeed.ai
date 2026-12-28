'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  ButtonVariant,
  LIBRARY_ELEMENT_KINDS,
  type LibraryElementKind,
  PageScope,
} from '@genfeedai/contracts';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import type { LibraryElement } from '@services/content/library-elements.service';
import Card from '@ui/card/Card';
import SearchField from '@ui/content/search-field/SearchField';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import Pagination from '@ui/navigation/pagination/Pagination';
import { Button } from '@ui/primitives/button';
import { Plus } from 'lucide-react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactElement, useRef, useState } from 'react';
import type { CharacterLifecycleSession } from '@/props/characters/characters-page.props';
import type { ElementDialogSession } from '@/props/characters/library-elements.props';

import CharacterAvailabilityDialog from './character-availability-dialog';
import CharacterCreateDialog from './character-create-dialog';
import CharacterReferencesDialog from './character-references-dialog';
import CharactersTable from './characters-table';
import ElementDialog from './element-dialog';
import ElementsTable from './elements-table';
import { useCharactersPage } from './use-characters-page';
import { useLibraryElements } from './use-library-elements';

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
  const [referencesCharacterId, setReferencesCharacterId] = useState<
    string | null
  >(null);
  const [lifecycle, setLifecycle] = useState<CharacterLifecycleSession>();
  const [search, setSearch] = useState('');
  const [kinds, setKinds] = useState<LibraryElementKind[]>([]);
  const [elementDialog, setElementDialog] = useState<ElementDialogSession>();
  const elementSessions = useRef(0);
  const appliedSearch = search.trim().replace(LEADING_AT, '');
  const { replace } = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const elementControls = useLibraryElements(kinds, appliedSearch);
  const {
    applyReferences,
    approve,
    approveCandidate,
    availabilityControls,
    brands,
    candidate,
    canManageCharacter,
    canManageSharing,
    characters,
    pageTotals,
    create,
    createCharacter,
    discardCandidate,
    generateSheet,
    isCreateDialogOpen,
    isCreating,
    isGenerating,
    isLoading,
    openCreateDialog,
    refreshCharacters,
    setIsCreateDialogOpen,
    step,
  } = useCharactersPage(scope, appliedSearch);

  const showCharacters = kinds.length === 0 || kinds.includes('CHARACTER');
  const showElements =
    kinds.length === 0 || kinds.some((kind) => kind !== 'CHARACTER');
  // A new search can leave the URL page past the last page of its results.
  const changeSearch = (value: string) => {
    setSearch(value);
    const params = new URLSearchParams(searchParams);
    if (!params.has('page')) {
      return;
    }
    params.delete('page');
    const query = params.toString();
    replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  const typeFacets: FilterMenuFacet[] = [
    {
      key: 'type',
      label: translateElements('filters.type'),
      onChange: (values) =>
        setKinds(LIBRARY_ELEMENT_KINDS.filter((kind) => values.includes(kind))),
      options: LIBRARY_ELEMENT_KINDS.map((kind) => ({
        label: translateElements(`kinds.${kind}`),
        value: kind,
      })),
      selection: 'multiple',
      values: kinds,
    },
  ];
  const openElementDialog = (element?: LibraryElement) => {
    elementSessions.current += 1;
    setElementDialog({ element, id: elementSessions.current });
  };
  // A save that settles late closes only the dialog it was started from.
  const closeElementDialog = (sessionId: number) =>
    setElementDialog((current) =>
      current?.id === sessionId ? undefined : current,
    );

  const finishLifecycle = () => {
    setLifecycle(undefined);
    void refreshCharacters();
  };

  const referencesCharacter = characters.find(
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
            <FilterMenu
              clearLabel={translateElements('filters.clear')}
              facets={typeFacets}
              isAttached
              label={translateElements('filters.type')}
              onClear={() => setKinds([])}
            />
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
                !isLoading && (characters.length > 0 || appliedSearch) ? (
                  <Button
                    onClick={openCreateDialog}
                    variant={ButtonVariant.SECONDARY}
                    withWrapper={false}
                  >
                    <Plus /> {translate('create.title')}
                  </Button>
                ) : null
              }
            />
          )
        }
      >
        <div className="flex flex-col gap-8">
          {showCharacters ? (
            <section className="flex flex-col gap-3">
              {showElements ? (
                <h2 className="text-sm font-semibold">
                  {translate('list.title')}
                </h2>
              ) : null}
              <CharactersTable
                canManageCharacter={canManageCharacter}
                canManageSharing={canManageSharing}
                characters={characters}
                isFiltered={Boolean(appliedSearch)}
                isLoading={isLoading}
                onCreate={
                  isOrganizationScope || appliedSearch
                    ? undefined
                    : openCreateDialog
                }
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
              />
              {!isLoading && characters.length > 0 ? (
                <AutoPagination
                  showTotal
                  totalLabel={translateTotal('characters', {
                    count: pageTotals.totalDocs,
                  })}
                  totals={pageTotals}
                />
              ) : null}
            </section>
          ) : null}
          {showElements && !isOrganizationScope ? (
            <section className="flex flex-col gap-3">
              {showCharacters ? (
                <h2 className="text-sm font-semibold">
                  {translateElements('title')}
                </h2>
              ) : null}
              <ElementsTable
                elements={elementControls.elements}
                isFiltered={Boolean(appliedSearch) || kinds.length > 0}
                isLoadFailed={elementControls.isLoadFailed}
                isLoading={elementControls.isLoading}
                onCreate={() => openElementDialog()}
                onEdit={openElementDialog}
                onRemove={(element) => {
                  void elementControls.remove(element);
                }}
                onRetry={elementControls.retry}
              />
              {elementControls.elements.length > 0 ? (
                <Pagination
                  currentPage={elementControls.currentPage}
                  onPageChange={elementControls.setPage}
                  totalItems={elementControls.pageTotals.totalDocs}
                  totalLabel={translateTotal('elements', {
                    count: elementControls.pageTotals.totalDocs,
                  })}
                  totalPages={elementControls.pageTotals.totalPages}
                />
              ) : null}
            </section>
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
