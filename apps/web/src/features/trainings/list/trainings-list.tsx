'use client';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { isSelfHostedDeployment } from '@genfeedai/config/deployment';
import { ButtonVariant, ModalEnum, PageScope } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  MODEL_TRAINING_FEATURE_FLAG,
} from '@genfeedai/contracts/constants';
import type { ITraining } from '@genfeedai/contracts/interfaces';
import { hasTrainingAccess } from '@genfeedai/pricing';
import { openModal } from '@helpers/ui/modal/modal.helper';
import { useSettingsHref } from '@hooks/navigation/use-settings-href';
import type { ContentProps } from '@props/layout/content.props';
import BuyerOnly from '@ui/billing/buyer-only/BuyerOnly';
import { createSummaryRowSidebar } from '@ui/display/table/summary-row-sidebar';
import AppTable from '@ui/display/table/Table';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Cpu, Lock, PauseCircle, Plus } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { useFeatureFlag } from '@/hooks/feature-flags/use-feature-flag/use-feature-flag';
import { buildTrainingsTableActions } from './components/TrainingsTableActions';
import { buildTrainingsTableColumns } from './components/TrainingsTableColumns';
import { useTrainingsList } from './useTrainingsList';

const TrainingSidebarActivity = dynamic(
  () => import('./components/TrainingSidebarActivity'),
  { ssr: false },
);

const TRAINING_UPGRADE_TIER_LABEL = 'Scale';

function getTrainingHref(training: ITraining): string {
  return `${APP_ROUTES.ADMIN.AUTOMATION.TRAININGS}/${training.id}`;
}

/**
 * Trainings list body — table, filters, empty state. Label, description and
 * brand are edited in place in the row sidebar.
 * Page chrome (title, refresh, create CTA) lives on the route shell
 * (Models settings layout, admin trainings page), same as ModelsList.
 */
export default function TrainingsList({
  scope = PageScope.ORGANIZATION,
  onRefreshRegister,
}: ContentProps & {
  onRefreshRegister?: (fn: (() => Promise<void>) | null) => void;
}) {
  const settingsHref = useSettingsHref();
  const rowSidebarT = useTranslations('ui.rowSidebar');
  const fieldsT = useTranslations('ui.rowSidebar.fields');
  const trainingT = useTranslations('ui.rowSidebar.training');
  const emptyT = useTranslations('ui.emptyStates.trainings');
  const translateTotal = useTranslations('ui.listTotals');
  const { brands, isReady, settings } = useBrand();
  const selfHostedDeployment = isSelfHostedDeployment();
  const canTrain =
    scope === PageScope.SUPERADMIN ||
    selfHostedDeployment ||
    hasTrainingAccess(settings?.subscriptionTier);
  // New trainings are paused while trained models are fixed (#14049).
  const isTrainingOpen = useFeatureFlag(MODEL_TRAINING_FEATURE_FLAG);

  const {
    trainings,
    pageTotals,
    isLoading,
    error,
    sortKey,
    sortDirection,
    onSortChange,
    handleRefresh,
    handleToggleActive,
    openDeleteConfirmation,
    saveTraining,
  } = useTrainingsList({
    // Skip list fetch on locked free cloud tiers.
    scope,
    onRefreshRegister: canTrain ? onRefreshRegister : undefined,
  });

  const columns = useMemo(
    () =>
      buildTrainingsTableColumns({
        scope,
        onToggleActive: handleToggleActive,
      }),
    [scope, handleToggleActive],
  );

  const actions = useMemo(
    () =>
      buildTrainingsTableActions({
        onDelete: openDeleteConfirmation,
      }),
    [openDeleteConfirmation],
  );

  const rowSidebar = useMemo(
    () =>
      createSummaryRowSidebar<ITraining>({
        getBadges: (training) =>
          training.status ? <Badge status={training.status} /> : null,
        getFacts: (training) => [
          {
            editor: {
              ariaLabel: fieldsT('label'),
              isRequired: true,
              kind: 'text',
              onSave: (label) => saveTraining(training.id, { label }),
              value: training.label,
            },
            id: 'label',
            label: fieldsT('label'),
          },
          {
            editor: {
              ariaLabel: fieldsT('description'),
              isMultiline: true,
              kind: 'text',
              onSave: (description) =>
                saveTraining(training.id, { description }),
              placeholder: '-',
              value: training.description,
            },
            id: 'description',
            label: fieldsT('description'),
          },
          {
            editor: {
              ariaLabel: fieldsT('brand'),
              kind: 'select',
              onSave: (brand) => saveTraining(training.id, { brand }),
              options: brands.map((brand) => ({
                label: brand.label,
                value: brand.id,
              })),
              placeholder: '-',
              value:
                typeof training.brand === 'string'
                  ? training.brand
                  : training.brand?.id,
            },
            id: 'brand',
            label: fieldsT('brand'),
          },
          {
            id: 'trigger',
            label: trainingT('triggerWord'),
            value: training.trigger,
          },
          {
            id: 'model',
            label: trainingT('baseModel'),
            value: training.model,
          },
          {
            id: 'provider',
            label: fieldsT('provider'),
            value: training.provider,
          },
          { id: 'steps', label: trainingT('steps'), value: training.steps },
          {
            editor: {
              ariaLabel: fieldsT('active'),
              isChecked: training.isActive !== false,
              kind: 'switch',
              onSave: (isActive) => saveTraining(training.id, { isActive }),
            },
            id: 'active',
            label: fieldsT('active'),
          },
        ],
        getId: (training) => training.id,
        getOpenHref:
          scope === PageScope.SUPERADMIN ? getTrainingHref : undefined,
        getSubtitle: (training) => training.externalId,
        getTitle: (training) => training.label,
        kind: 'model',
        renderExtra: (training) => (
          <TrainingSidebarActivity training={training} />
        ),
      }),
    [brands, saveTraining, scope, fieldsT, trainingT],
  );

  if (isReady && scope !== PageScope.SUPERADMIN && !canTrain) {
    // No upgrade offer for a feature that is paused.
    if (!isTrainingOpen) {
      return (
        <EmptyState
          surface="card"
          description={emptyT('pausedDescription')}
          icon={PauseCircle}
          title={emptyT('pausedTitle')}
        />
      );
    }

    return (
      <EmptyState
        surface="card"
        actions={
          <BuyerOnly>
            <Button asChild variant={ButtonVariant.DEFAULT} withWrapper={false}>
              <Link href={settingsHref(APP_ROUTES.SETTINGS.SUBSCRIPTION)}>
                Get {TRAINING_UPGRADE_TIER_LABEL}
              </Link>
            </Button>
          </BuyerOnly>
        }
        icon={Lock}
        title={`Unlock trainings with ${TRAINING_UPGRADE_TIER_LABEL}`}
      />
    );
  }

  return (
    <>
      {isTrainingOpen ? null : (
        <Alert className="mb-4" variant="info">
          <AlertTitle>{emptyT('pausedTitle')}</AlertTitle>
          <AlertDescription>{emptyT('pausedDescription')}</AlertDescription>
        </Alert>
      )}

      <AppTable<ITraining>
        error={
          error
            ? {
                title: 'Failed to load trainings',
                description: error,
                onRetry: () => handleRefresh(),
              }
            : undefined
        }
        items={trainings}
        columns={columns}
        actions={actions}
        getRowKey={(training) => training.id}
        getRowLink={
          scope === PageScope.SUPERADMIN
            ? (training) => ({
                href: getTrainingHref(training),
                label: rowSidebarT('openNamed', { name: training.label }),
              })
            : undefined
        }
        rowSidebar={rowSidebar}
        sortKey={sortKey}
        sortDirection={sortDirection}
        onSortChange={onSortChange}
        isLoading={isLoading}
        emptyLabel="No trainings found"
        empty={
          scope !== PageScope.SUPERADMIN
            ? {
                action: isTrainingOpen
                  ? {
                      icon: Plus,
                      label: emptyT('action'),
                      onClick: () => openModal(ModalEnum.TRAINING_UPLOAD),
                    }
                  : undefined,
                description: emptyT('description'),
                icon: Cpu,
                title: emptyT('title'),
              }
            : undefined
        }
      />

      <div className="mt-4">
        <AutoPagination
          showTotal
          totalLabel={translateTotal('trainings', {
            count: pageTotals.totalDocs,
          })}
          totals={pageTotals}
        />
      </div>
    </>
  );
}
