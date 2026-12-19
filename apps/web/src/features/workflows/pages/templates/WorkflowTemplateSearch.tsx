import SearchField from '@ui/content/search-field/SearchField';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { useTranslations } from 'next-intl';
import type { WorkflowTemplateSearchProps } from '@/features/workflows/props/workflow-templates-page.props';
import { CATALOG_SOURCES, isCatalogSource } from './workflow-template-catalog';

export default function WorkflowTemplateSearch({
  categories = [],
  onCategoryChange,
  onClear,
  onSearch,
  onSourceChange,
  searchQuery,
  selectedCategory,
  selectedSource,
}: WorkflowTemplateSearchProps) {
  const translate = useTranslations('pages.workflows.templates');

  return (
    <SearchField
      ariaLabel={translate('searchPlaceholder')}
      onSearch={onSearch}
      placeholder={translate('searchPlaceholder')}
      value={searchQuery}
    >
      <FilterMenu
        isAttached
        facets={[
          ...(onCategoryChange
            ? [
                {
                  defaultValue: 'all',
                  key: 'category',
                  label: translate('category'),
                  onChange: onCategoryChange,
                  options: [
                    { label: translate('categories.all'), value: 'all' },
                    ...categories.map(({ id, label }) => ({
                      label,
                      value: id,
                    })),
                  ],
                  selection: 'single' as const,
                  value: selectedCategory,
                },
              ]
            : []),
          {
            defaultValue: 'all',
            key: 'source',
            label: translate('source'),
            onChange: (value: string) => {
              if (isCatalogSource(value)) {
                onSourceChange(value);
              }
            },
            options: CATALOG_SOURCES.map((source) => ({
              label: translate(`sources.${source}`),
              value: source,
            })),
            selection: 'single' as const,
            value: selectedSource,
          },
        ]}
        onClear={onClear}
      />
    </SearchField>
  );
}
