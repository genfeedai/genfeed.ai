'use client';

import { ButtonVariant, ModalEnum, PageScope } from '@genfeedai/contracts';
import type { IFiltersState } from '@genfeedai/contracts/interfaces/utils/filters.interface';
import { openModal } from '@helpers/ui/modal/modal.helper';
import { Button } from '@ui/primitives/button';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import FiltersSearch from '@/components/content/filters-button/FiltersSearch';
import type { ITagsPageProps } from '@/features/admin/props/tags.props';

import TagsLayout from './tags-layout';
import TagsList from './tags-list';

function handleAddTag() {
  openModal(ModalEnum.TAG);
}

export default function TagsPage({ scope, filter }: ITagsPageProps) {
  const translate = useTranslations('pages.adminContent.tags');
  const [filters, setFilters] = useState<IFiltersState>({
    format: '',
    model: '',
    provider: '',
    search: '',
    sort: 'createdAt',
    status: '',
    type: '',
  });

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const handleRefresh = () => {
    setIsRefreshing(true);
    setRefreshTrigger((prev) => prev + 1);
  };

  return (
    <TagsLayout
      scope={scope}
      onRefresh={handleRefresh}
      isRefreshing={isRefreshing}
      search={
        <FiltersSearch
          filters={filters}
          hasAdminScope={scope === PageScope.SUPERADMIN}
          onFiltersChange={(f: IFiltersState) => {
            setFilters(f);
          }}
          visibleFilters={{
            format: false,
            model: false,
            provider: false,
            sort: true,
            status: false,
            type: true,
          }}
        />
      }
      primaryAction={
        scope === PageScope.SUPERADMIN ? (
          <Button
            variant={ButtonVariant.DEFAULT}
            onClick={handleAddTag}
            icon={<Plus />}
            label={translate('add')}
          />
        ) : undefined
      }
    >
      <TagsList
        scope={scope}
        filter={filter}
        externalFilters={filters}
        refreshTrigger={refreshTrigger}
        onRefreshingChange={setIsRefreshing}
      />
    </TagsLayout>
  );
}
