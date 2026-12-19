'use client';

import { useTraining } from '@contexts/content/training-context/training-context';
import { PageScope, TrainingStatus } from '@genfeedai/contracts';
import {
  EMPTY_PAGE_TOTALS,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import type { IPaginatedResponse } from '@genfeedai/contracts/interfaces';
import { Code } from '@genfeedai/ui';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import type { Image } from '@models/ingredients/image.model';
import { TrainingsService } from '@services/ai/trainings.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQuery } from '@tanstack/react-query';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { EmptyState } from '@ui/primitives/empty-state';
import { Image as LucideImage } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import IngredientsMediaGrid from '@/components/ingredients/list/media-grid/IngredientsMediaGrid';

const EMPTY_IMAGES: Image[] = [];
/** Marks where the trigger word sits in the translated hint. */
const TRIGGER_PLACEHOLDER = '\uE000';

export default function TrainingImagesTab({
  scope = PageScope.ORGANIZATION,
}: {
  scope?: PageScope;
}) {
  const translate = useTranslations('pages.adminTrainings.imagesTab');
  const translateTotal = useTranslations('ui.listTotals');
  const { training } = useTraining();
  const searchParams = useSearchParams();
  const currentPage = Number(searchParams.get('page')) || 1;

  const notificationsService = NotificationsService.getInstance();

  const getTrainingsService = useAuthedService((token: string) =>
    TrainingsService.getInstance(token),
  );
  const hasTrainingModel = Boolean(training?.model);

  const {
    data: imagesPage,
    isLoading,
    error,
  } = useQuery<IPaginatedResponse<Image>>({
    queryKey: [
      'training-images',
      training?.id,
      scope,
      training?.brand,
      currentPage,
    ],
    queryFn: async ({ signal }) => {
      const url = `GET /trainings/${training.id}/images`;
      const service = await getTrainingsService();
      const data = await service.getTrainingImages(
        training.id,
        {
          brand: scope === PageScope.BRAND ? training.brand : undefined,
          limit: ITEMS_PER_PAGE,
          page: currentPage,
        },
        signal,
      );
      logger.info(`${url} success`, data);
      return data;
    },
    enabled: hasTrainingModel,
  });

  const generatedAssets = imagesPage?.items ?? EMPTY_IMAGES;

  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (error) {
      logger.error('GET /trainings/:id/images failed', error);
      notificationsService.error(translate('fetchFailed'));
    }
  }, [error, notificationsService, translate]);

  if (error) {
    return <EmptyState icon={LucideImage} title={translate('loadError')} />;
  }

  if (!hasTrainingModel) {
    return (
      <EmptyState icon={LucideImage} title={translate('modelUnavailable')} />
    );
  }

  const [triggerHintBefore = '', triggerHintAfter = ''] = translate(
    'triggerHint',
    { trigger: TRIGGER_PLACEHOLDER },
  ).split(TRIGGER_PLACEHOLDER);

  const content =
    isLoading && generatedAssets.length === 0 ? (
      <IngredientsMediaGrid isLoading items={[]} />
    ) : generatedAssets.length === 0 ? (
      <EmptyState
        description={
          training?.status === TrainingStatus.COMPLETED ? (
            <>
              {triggerHintBefore}
              <Code>{training.trigger}</Code>
              {triggerHintAfter}
            </>
          ) : undefined
        }
        icon={LucideImage}
        title={translate('empty')}
      />
    ) : (
      <IngredientsMediaGrid
        isActionsEnabled={false}
        isLoading={false}
        isTimeGroupingEnabled={false}
        items={generatedAssets}
      />
    );

  return (
    <>
      {content}
      <div className="mt-4">
        <AutoPagination
          showTotal
          totalLabel={translateTotal('images', {
            count: imagesPage?.total ?? 0,
          })}
          totals={
            imagesPage
              ? {
                  totalDocs: imagesPage.total,
                  totalPages: imagesPage.totalPages,
                }
              : EMPTY_PAGE_TOTALS
          }
        />
      </div>
    </>
  );
}
