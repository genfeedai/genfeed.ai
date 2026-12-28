import {
  ModelsToolbarProvider,
  useModelsToolbar,
} from '@contexts/models/models-toolbar-context/models-toolbar-context';
import { MODEL_CATEGORY_PARAM } from '@genfeedai/contracts/constants';
import SearchField from '@ui/content/search-field/SearchField';
import Container from '@ui/layout/container/Container';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Cpu } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { CustomerModelsPageProps } from '@/features/admin/props/customer-settings.props';
import { resolveModelCategoryGroupKey } from '@/features/models/list/components/models-catalog-overview.helpers';
import ModelsList from '@/features/models/list/models-list';

function CustomerModels({ organizationId }: CustomerModelsPageProps) {
  const translate = useTranslations('pages.adminOrganizationReleases.menu');
  const searchParams = useSearchParams();
  const toolbar = useModelsToolbar();

  return (
    <Container
      icon={Cpu}
      label={translate('models')}
      leading={
        toolbar ? (
          <SearchField
            onSearch={toolbar.search.onSearch}
            placeholder={toolbar.search.placeholder}
            value={toolbar.search.value}
          >
            <FilterMenu
              facets={toolbar.facets}
              isAttached
              onClear={toolbar.onClear}
            />
          </SearchField>
        ) : undefined
      }
    >
      <ModelsList
        customerOrganizationId={organizationId}
        type={
          resolveModelCategoryGroupKey(
            searchParams.get(MODEL_CATEGORY_PARAM),
          ) ?? 'all'
        }
      />
    </Container>
  );
}

/** The models the customer can use: the list everyone has, for its catalog. */
export default function CustomerModelsPage({
  organizationId,
}: CustomerModelsPageProps) {
  return (
    <ModelsToolbarProvider>
      <CustomerModels organizationId={organizationId} />
    </ModelsToolbarProvider>
  );
}
