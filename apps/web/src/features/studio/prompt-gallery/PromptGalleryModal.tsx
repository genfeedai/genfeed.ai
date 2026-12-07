'use client';

import { ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import type { PromptCatalogPrompt } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import { PROMPT_CATALOG_DATA } from '@genfeedai/contracts/constants/prompt-catalog.generated';
import { closeModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import SearchField from '@ui/content/search-field/SearchField';
import Masonry from '@ui/display/masonry/Masonry';
import Modal from '@ui/modals/modal/Modal';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Button } from '@ui/primitives/button';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import PromptGalleryDetail from './PromptGalleryDetail';
import PromptGalleryTile from './PromptGalleryTile';
import {
  filterPromptGallery,
  PROMPT_GALLERY_MAKES,
  type PromptGalleryMakes,
  promptGalleryMediaKey,
} from './prompt-gallery.util';

interface PromptGalleryModalProps {
  /** Puts the prompt in the prompt bar; the modal closes after. */
  onUse: (prompt: PromptCatalogPrompt) => void;
  prompts?: readonly PromptCatalogPrompt[];
}

function PromptGalleryBody({
  onUse,
  prompts,
}: Required<PromptGalleryModalProps>) {
  const translate = useTranslations('pages.studioPlayground.promptGallery');
  const [query, setQuery] = useState('');
  const [makes, setMakes] = useState<PromptGalleryMakes>('all');
  const [selected, setSelected] = useState<PromptCatalogPrompt | null>(null);
  const visible = useMemo(
    () => filterPromptGallery(prompts, { makes, query }),
    [makes, prompts, query],
  );
  const clearFilters = () => {
    setMakes('all');
    setQuery('');
  };
  const facets: FilterMenuFacet[] = [
    {
      defaultValue: 'all',
      key: 'makes',
      label: translate('filters.makes'),
      onChange: (value) =>
        setMakes(
          PROMPT_GALLERY_MAKES.find((option) => option === value) ?? 'all',
        ),
      options: PROMPT_GALLERY_MAKES.map((option) => ({
        label: translate(
          option === 'all'
            ? 'filters.anything'
            : `makes.${promptGalleryMediaKey(option)}`,
        ),
        value: option,
      })),
      selection: 'single',
      value: makes,
    },
  ];

  if (selected) {
    return (
      <PromptGalleryDetail
        onBack={() => setSelected(null)}
        onUse={onUse}
        prompt={selected}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-col gap-4">
      <SearchField
        ariaLabel={translate('searchLabel')}
        onSearch={setQuery}
        placeholder={translate('searchPlaceholder')}
        value={query}
      >
        <FilterMenu facets={facets} isAttached onClear={clearFilters} />
      </SearchField>
      {visible.length === 0 ? (
        <div className="flex min-h-[240px] flex-col items-center justify-center gap-2 text-center">
          <p className="text-sm text-foreground/50">{translate('empty')}</p>
          <Button onClick={clearFilters} variant={ButtonVariant.SECONDARY}>
            {translate('clearFilters')}
          </Button>
        </div>
      ) : (
        <Masonry>
          {visible.map((prompt) => (
            <PromptGalleryTile
              isSelected={false}
              key={prompt.key}
              onInspect={setSelected}
              onUse={onUse}
              prompt={prompt}
            />
          ))}
        </Masonry>
      )}
    </div>
  );
}

/**
 * The full-size gallery of Genfeed's catalog prompts, opened from the
 * Presets menu in the prompt bar. It holds prompts only (text, no settings);
 * a preset is a prompt plus the settings it sets, and lives in the menu.
 */
export default function PromptGalleryModal({
  onUse,
  prompts = PROMPT_CATALOG_DATA,
}: PromptGalleryModalProps) {
  const translate = useTranslations('pages.studioPlayground.promptGallery');
  return (
    <Modal
      id={ModalEnum.PROMPT_GALLERY}
      isFullScreen
      title={translate('title')}
    >
      <PromptGalleryBody
        onUse={(prompt) => {
          onUse(prompt);
          closeModal(ModalEnum.PROMPT_GALLERY);
        }}
        prompts={prompts}
      />
    </Modal>
  );
}
