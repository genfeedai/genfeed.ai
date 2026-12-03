import { ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isCollectionFetchReady,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { ContentPlansService } from '@services/content/content-plans.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { GeneratePlanFormState } from '@/features/automation/props/content-plans-section.props';
import { useContentPlans } from '@/hooks/data/content-plans/use-content-plans';

export function useContentPlansSection() {
  const translate = useTranslations('common.automation.contentPlans');
  const scope = useCollectionScope();
  const { brandId } = scope;
  const isFetchReady = isCollectionFetchReady(scope) && Boolean(brandId);
  const notificationsService = NotificationsService.getInstance();
  const searchParams = useSearchParams();
  const currentPage = Number(searchParams.get('page')) || 1;
  const {
    plans,
    pageTotals,
    isLoading: isPlansLoading,
    refresh,
  } = useContentPlans({
    brandId,
    enabled: isFetchReady,
    limit: ITEMS_PER_PAGE,
    page: currentPage,
  });

  // The read is held until the scope resolves; that wait is still loading.
  const isLoading = !scope.isReady || isPlansLoading;

  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const getService = useAuthedService((token: string) =>
    ContentPlansService.getInstance(token),
  );

  const handleDialogChange = useCallback((isOpen: boolean) => {
    setIsDialogOpen(isOpen);
  }, []);

  const handleSubmit = useCallback(
    async (form: GeneratePlanFormState) => {
      if (!brandId) {
        notificationsService.error(translate('generateError'));
        return;
      }

      setIsSubmitting(true);
      try {
        const service = await getService();
        const topics = form.topics
          .split(',')
          .map((topic) => topic.trim())
          .filter((topic) => topic.length > 0);

        await service.generate(brandId, {
          itemCount: form.itemCount ? Number(form.itemCount) : undefined,
          periodEnd: form.periodEnd,
          periodStart: form.periodStart,
          seeds: {
            advertiserIds: form.advertiserIds,
            isImportedHistoryIncluded: form.isImportedHistoryIncluded,
            isPatternsIncluded: form.isPatternsIncluded,
            sourceIds: form.sourceIds,
          },
          topics: topics.length > 0 ? topics : undefined,
        });

        notificationsService.success(translate('generateSuccess'));
        handleDialogChange(false);
        await refresh();
      } catch (error) {
        logger.error('Failed to generate content plan', { error });
        notificationsService.error(translate('generateError'));
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      brandId,
      getService,
      handleDialogChange,
      notificationsService,
      refresh,
      translate,
    ],
  );

  return {
    brandId,
    handleDialogChange,
    handleSubmit,
    isDialogOpen,
    isLoading,
    isSubmitting,
    plans,
    pageTotals,
    setIsDialogOpen,
  };
}
