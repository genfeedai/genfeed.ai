'use client';

import { useTraining } from '@contexts/content/training-context/training-context';
import {
  EMPTY_PAGE_TOTALS,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import type { IPaginatedResponse } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import type { Image } from '@models/ingredients/image.model';
import { TrainingsService } from '@services/ai/trainings.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQuery } from '@tanstack/react-query';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { EmptyState } from '@ui/primitives/empty-state';
import { Database } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import IngredientsMediaGrid from '@/components/ingredients/list/media-grid/IngredientsMediaGrid';

const EMPTY_IMAGES: Image[] = [];

export default function TrainingSourcesTab() {
  const translate = useTranslations('pages.adminTrainings.sourcesTab');
  const translateTotal = useTranslations('ui.listTotals');
  const { training } = useTraining();
  const searchParams = useSearchParams();
  const currentPage = Number(searchParams.get('page')) || 1;

  const notificationsService = NotificationsService.getInstance();

  const getTrainingsService = useAuthedService((token: string) =>
    TrainingsService.getInstance(token),
  );

  const {
    data: sourcesPage,
    isLoading,
    error,
  } = useQuery<IPaginatedResponse<Image>>({
    queryKey: ['training-sources', training.id, currentPage],
    queryFn: async ({ signal }) => {
      const url = `GET /trainings/${training.id}/sources`;
      const service = await getTrainingsService();
      const data = await service.getTrainingSources(
        training.id,
        { limit: ITEMS_PER_PAGE, page: currentPage },
        signal,
      );
      logger.info(`${url} success`, data);
      return data;
    },
    enabled: Boolean(training.id),
  });

  const sourceImages = sourcesPage?.items ?? EMPTY_IMAGES;

  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (error) {
      logger.error('GET /trainings/:id/sources failed', error);
      notificationsService.error(translate('fetchFailed'));
    }
  }, [error, notificationsService, translate]);

  const content =
    isLoading && sourceImages.length === 0 ? (
      <IngredientsMediaGrid isLoading items={[]} />
    ) : sourceImages.length === 0 ? (
      <EmptyState icon={Database} title={translate('empty')} />
    ) : (
      <IngredientsMediaGrid
        isActionsEnabled={false}
        isLoading={false}
        isTimeGroupingEnabled={false}
        items={sourceImages}
      />
    );

  return (
    <>
      {content}
      <div className="mt-4">
        <AutoPagination
          showTotal
          totalLabel={translateTotal('sources', {
            count: sourcesPage?.total ?? 0,
          })}
          totals={
            sourcesPage
              ? {
                  totalDocs: sourcesPage.total,
                  totalPages: sourcesPage.totalPages,
                }
              : EMPTY_PAGE_TOTALS
          }
        />
      </div>
    </>
  );
}
