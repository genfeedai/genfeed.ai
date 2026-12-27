import { useModelsContext } from '@contexts/models/models-context/models-context';
import { useModelsToolbar } from '@contexts/models/models-toolbar-context/models-toolbar-context';
import { useTrainingsContext } from '@contexts/models/trainings-context/trainings-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { isSelfHostedDeployment } from '@genfeedai/config/deployment';
import { ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import { MODEL_TRAINING_FEATURE_FLAG } from '@genfeedai/contracts/constants';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { hasTrainingAccess } from '@genfeedai/pricing';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import { openModal } from '@helpers/ui/modal/modal.helper';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SearchField from '@ui/content/search-field/SearchField';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Button } from '@ui/primitives/button';
import { Cpu, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useCallback } from 'react';
import { LazyModalTrainingNew } from '@/components/lazy/modal/LazyModal';
import { useFeatureFlag } from '@/hooks/feature-flags/use-feature-flag/use-feature-flag';

// The Filters menu switches between the catalog, the organization's trainings
// and its managed custom models, and carries the catalog's category filter.
const MODEL_TYPE_OPTIONS = [
  { value: 'all', labelKey: 'catalog' },
  { value: 'trainings', labelKey: 'trainings' },
  { value: 'custom', labelKey: null },
] as const;

type ModelTypeValue = (typeof MODEL_TYPE_OPTIONS)[number]['value'];

export default function ModelsLayoutContent({
  activeType,
  children,
}: {
  activeType: ModelTypeValue;
  children: ReactNode;
}) {
  const translate = useTranslations('pages.organizationSettings.modelsLayout');

  const translateCustomModels = useTranslations(
    'pages.settings.organizationCustomModels',
  );
  const translateFilters = useTranslations('pages.models');
  const router = useRouter();
  const settingsModalHref = useSettingsModalHref();
  const { settings } = useBrand();
  const toolbar = useModelsToolbar();
  // New trainings are paused while trained models are fixed (#14049).
  const isTrainingOpen = useFeatureFlag(MODEL_TRAINING_FEATURE_FLAG);
  const canTrain =
    isTrainingOpen &&
    (isSelfHostedDeployment() || hasTrainingAccess(settings?.subscriptionTier));

  const { refreshTrainings, isRefreshing: isRefreshingTrainings } =
    useTrainingsContext();
  const { refreshModels, isRefreshing: isRefreshingModels } =
    useModelsContext();

  const isTrainingsTab = activeType === 'trainings';
  const isCustomModelsTab = activeType === 'custom';
  const isRefreshing = isTrainingsTab
    ? isRefreshingTrainings
    : isRefreshingModels;

  const handleRefresh = useCallback(() => {
    if (isTrainingsTab) {
      refreshTrainings?.();
    } else {
      refreshModels?.();
    }
  }, [isTrainingsTab, refreshTrainings, refreshModels]);

  const handleTypeChange = useCallback(
    (value: string) => {
      const next = MODEL_TYPE_OPTIONS.find((option) => option.value === value);
      if (!next || next.value === activeType) {
        return;
      }
      router.push(
        settingsModalHref(
          next.value === 'all'
            ? 'organization/models'
            : `organization/models/${next.value}`,
        ),
        { scroll: false },
      );
    },
    [activeType, router, settingsModalHref],
  );

  const typeFacet: FilterMenuFacet = {
    defaultValue: 'all',
    isCounted: false,
    key: 'type',
    label: translateFilters('modelType'),
    onChange: handleTypeChange,
    options: MODEL_TYPE_OPTIONS.map((option) => ({
      label: option.labelKey
        ? translate(option.labelKey)
        : translateCustomModels('title'),
      value: option.value,
    })),
    selection: 'single',
    value: activeType,
  };
  const facets: FilterMenuFacet[] = [
    typeFacet,
    ...(activeType === 'all' ? (toolbar?.facets ?? []) : []),
  ];

  const clearFilters = () => {
    toolbar?.onClear();
  };
  // The catalog has a search, so its Filters menu sits inside that field. The
  // other views have none, so the menu stands alone.
  const hasSearch = activeType === 'all' && toolbar != null;

  return (
    <Container
      label={translate('models')}
      icon={Cpu}
      leading={
        hasSearch ? (
          <SearchField
            onSearch={toolbar.search.onSearch}
            placeholder={toolbar.search.placeholder}
            value={toolbar.search.value}
          >
            <FilterMenu facets={facets} isAttached onClear={clearFilters} />
          </SearchField>
        ) : undefined
      }
      refresh={
        isCustomModelsTab ? undefined : (
          <ButtonRefresh onClick={handleRefresh} isRefreshing={isRefreshing} />
        )
      }
      right={
        <SubbarControls
          filters={
            hasSearch ? null : (
              <FilterMenu facets={facets} onClear={clearFilters} />
            )
          }
          primaryAction={
            isTrainingsTab && canTrain ? (
              <Button
                label={translate('training')}
                icon={<Plus />}
                variant={ButtonVariant.DEFAULT}
                onClick={() => openModal(ModalEnum.TRAINING_UPLOAD)}
              />
            ) : null
          }
        />
      }
    >
      {children}

      {isTrainingsTab && canTrain ? <LazyModalTrainingNew /> : null}
    </Container>
  );
}
