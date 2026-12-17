import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { getJsonApiErrorMessage } from '@genfeedai/services/core/json-api-error-message';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import type { VideosService } from '@genfeedai/services/ingredients/videos.service';
import { isVideoIngredient } from '@genfeedai/utils/media/ingredient-type.util';
import { useIngredientServices } from '@hooks/data/ingredients/use-ingredient-services/use-ingredient-services';
import { useVideoVersionRefresh } from '@hooks/ui/ingredient/use-video-version-refresh/use-video-version-refresh';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useRef, useState } from 'react';

interface UseVideoTranslationOptions {
  onRefresh?: () => void | Promise<void>;
}

interface TranslationSubmission {
  idempotencyKey: string;
  picks: string;
}

/**
 * Holds the video being translated and sends the picked languages once the
 * person confirms. Each language arrives as its own linked version. When
 * nothing could start, the video stays held so the picks can be sent again,
 * under the same key in case the first request did reach the server.
 */
export function useVideoTranslation({
  onRefresh,
}: UseVideoTranslationOptions = {}) {
  const translate = useTranslations('common.videoCreativeActions.translate');
  const locale = useLocale();
  const { getVideosService } = useIngredientServices();
  const { isAwaitingVersions, refreshWhenVersionsReady } =
    useVideoVersionRefresh({ onRefresh });
  const failedSubmissionRef = useRef<TranslationSubmission | null>(null);
  const [translateIngredient, setTranslateIngredient] =
    useState<IIngredient | null>(null);

  const handleTranslate = useCallback(
    (ingredient: IIngredient) => {
      if (!isVideoIngredient(ingredient)) {
        NotificationsService.getInstance().error(translate('notVideo'));
        return;
      }
      setTranslateIngredient({ ...ingredient });
    },
    [translate],
  );

  const clearTranslate = useCallback(() => {
    setTranslateIngredient(null);
  }, []);

  const executeTranslate = useCallback(
    async (languages: ContentLanguage[]) => {
      if (!translateIngredient) {
        return;
      }
      const notifications = NotificationsService.getInstance();
      const { id } = translateIngredient;
      const url = `POST /videos/${id}/translate`;
      const picks = [id, ...[...languages].sort()].join(',');
      const submission =
        failedSubmissionRef.current?.picks === picks
          ? failedSubmissionRef.current
          : { idempotencyKey: crypto.randomUUID(), picks };
      failedSubmissionRef.current = submission;

      try {
        const service = (await getVideosService()) as VideosService;
        const versions = await service.postTranslate(id, {
          idempotencyKey: submission.idempotencyKey,
          languages,
        });
        failedSubmissionRef.current = null;
        logger.info(`${url} success`);

        const started = new Set(versions.map((version) => version.language));
        const refused = languages.filter((language) => !started.has(language));
        if (refused.length > 0) {
          const names = new Intl.DisplayNames([locale], { type: 'language' });
          notifications.warning(
            translate('partial', {
              count: versions.length,
              languages: new Intl.ListFormat(locale).format(
                refused.map((language) => names.of(language) ?? language),
              ),
            }),
          );
        } else {
          notifications.success(
            translate('started', { count: versions.length }),
          );
        }

        setTranslateIngredient(null);
        refreshWhenVersionsReady(...versions);
      } catch (error) {
        logger.error(`${url} failed`, error);
        notifications.error(getJsonApiErrorMessage(error, translate('failed')));
      }
    },
    [
      getVideosService,
      locale,
      refreshWhenVersionsReady,
      translate,
      translateIngredient,
    ],
  );

  return {
    clearTranslate,
    executeTranslate,
    handleTranslate,
    isAwaitingVersions,
    translateIngredient,
  };
}
