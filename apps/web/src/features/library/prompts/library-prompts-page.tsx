'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type { PromptCatalogPrompt } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import { PROMPT_CATALOG_DATA } from '@genfeedai/contracts/constants/prompt-catalog.generated';
import { APP_ROUTES } from '@genfeedai/contracts/constants/routes.constant';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import SearchField from '@ui/content/search-field/SearchField';
import OrderedMasonry from '@ui/display/masonry/OrderedMasonry';
import Container from '@ui/layout/container/Container';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Button } from '@ui/primitives/button';
import { MessageSquareText } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactElement, useMemo, useState } from 'react';
import { useIsAppAvailable } from '@/components/shell/use-available-rail-apps';
import { buildStudioPromptEntryHref } from '@/features/studio/playground/utils/studio-prompt-entry';
import LibraryPromptDetailsPanel from './LibraryPromptDetailsPanel';
import LibraryPromptTile from './LibraryPromptTile';
import LibraryPromptValuesDialog from './LibraryPromptValuesDialog';
import {
  filterLibraryPrompts,
  LIBRARY_PROMPT_MAKES,
  type LibraryPromptMakes,
  libraryPromptMediaKey,
  libraryPromptValueNames,
} from './library-prompt.util';

/**
 * The catalog's prompts as the shop's picture tiles in the Library's masonry.
 * Use opens the prompt in the Playground, ready to generate; the result lands
 * in the Library like any other generation.
 */
export default function LibraryPromptsPage({
  prompts = PROMPT_CATALOG_DATA,
}: {
  prompts?: readonly PromptCatalogPrompt[];
}): ReactElement {
  const translate = useTranslations('pages.library.prompts');
  const { href } = useOrgUrl();
  const { push } = useRouter();
  const isPlaygroundAvailable = useIsAppAvailable('playground');
  const [query, setQuery] = useState('');
  const [makes, setMakes] = useState<LibraryPromptMakes>('all');
  const [details, setDetails] = useState<PromptCatalogPrompt | null>(null);
  const [valuesPrompt, setValuesPrompt] = useState<PromptCatalogPrompt | null>(
    null,
  );

  const visible = useMemo(
    () => filterLibraryPrompts(prompts, { makes, query }),
    [makes, prompts, query],
  );

  const openInPlayground = (prompt: PromptCatalogPrompt, text: string) => {
    setValuesPrompt(null);
    push(
      buildStudioPromptEntryHref(href(APP_ROUTES.STUDIO.PLAYGROUND), {
        text,
        type: prompt.mediaType ?? null,
      }),
    );
  };
  const use = (prompt: PromptCatalogPrompt) => {
    if (libraryPromptValueNames(prompt.text).length > 0) {
      setValuesPrompt(prompt);
      return;
    }
    openInPlayground(prompt, prompt.text);
  };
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
          LIBRARY_PROMPT_MAKES.find((option) => option === value) ?? 'all',
        ),
      options: LIBRARY_PROMPT_MAKES.map((option) => ({
        label: translate(
          option === 'all'
            ? 'filters.anything'
            : `makes.${libraryPromptMediaKey(option)}`,
        ),
        value: option,
      })),
      selection: 'single',
      value: makes,
    },
  ];

  return (
    <Container
      icon={MessageSquareText}
      label={translate('title')}
      leading={
        <SearchField
          ariaLabel={translate('searchLabel')}
          onSearch={setQuery}
          placeholder={translate('searchPlaceholder')}
          value={query}
        >
          <FilterMenu facets={facets} isAttached onClear={clearFilters} />
        </SearchField>
      }
    >
      <div data-testid="library-prompts-content">
        {visible.length === 0 ? (
          <div className="flex min-h-[240px] flex-col items-center justify-center gap-2 text-center">
            <p className="text-sm text-foreground/50">{translate('empty')}</p>
            <Button onClick={clearFilters} variant={ButtonVariant.SECONDARY}>
              {translate('clearFilters')}
            </Button>
          </div>
        ) : (
          <OrderedMasonry>
            {visible.map((prompt) => (
              <LibraryPromptTile
                isSelected={details?.key === prompt.key}
                key={prompt.key}
                onInspect={setDetails}
                onUse={isPlaygroundAvailable ? use : undefined}
                prompt={prompt}
              />
            ))}
          </OrderedMasonry>
        )}
      </div>
      <LibraryPromptDetailsPanel
        onClose={() => setDetails(null)}
        onUse={isPlaygroundAvailable ? use : undefined}
        prompt={details}
      />
      {valuesPrompt ? (
        <LibraryPromptValuesDialog
          key={valuesPrompt.key}
          onClose={() => setValuesPrompt(null)}
          onOpen={openInPlayground}
          prompt={valuesPrompt}
        />
      ) : null}
    </Container>
  );
}
