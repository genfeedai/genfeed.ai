import { Skeleton } from '@ui/primitives/skeleton';
import { useTranslations } from 'next-intl';
import MenuItem from '@/components/menus/item/MenuItem';
import type { WorkflowTemplateCategoriesProps } from '@/features/workflows/props/workflow-templates-page.props';

const LOADING_ROWS = 8;

/** The category column beside the templates, stacked above them when narrow. */
export default function WorkflowTemplateCategories({
  categories,
  isLoading,
  onSelect,
  selectedCategory,
  totalCount,
}: WorkflowTemplateCategoriesProps) {
  const translate = useTranslations('pages.workflows.templates');

  return (
    <nav
      aria-busy={isLoading || undefined}
      aria-label={translate('sections.browseByType')}
      className="max-h-[35dvh] min-w-0 overflow-y-auto xl:sticky xl:top-6 xl:max-h-[calc(100dvh-8rem)] xl:self-start"
      data-testid="templates-browse-section"
    >
      {isLoading ? (
        <div className="flex flex-col gap-1">
          {Array.from({ length: LOADING_ROWS }).map((_, index) => (
            <Skeleton
              // biome-ignore lint/suspicious/noArrayIndexKey: Fixed loading slots have positional identity.
              key={index}
              className="h-8 w-full"
              variant="rounded"
            />
          ))}
        </div>
      ) : (
        <ul className="flex flex-col gap-px">
          <MenuItem
            count={totalCount}
            isActive={selectedCategory === 'all'}
            label={translate('categories.all')}
            onClick={() => onSelect('all')}
            variant="icon"
          />
          {categories.map((category) => (
            <MenuItem
              key={category.id}
              count={category.count}
              isActive={selectedCategory === category.id}
              label={category.label}
              onClick={() => onSelect(category.id)}
              variant="icon"
            />
          ))}
        </ul>
      )}
    </nav>
  );
}
