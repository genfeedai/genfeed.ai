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

/**
 * Holds the video being translated and sends the picked languages once the
 * person confirms. Each language arrives as its own linked version. When
 * nothing could start, the video stays held so the picks can be sent again.
 * Every set of picks keeps its own key until the server answers it, in case a
 * request whose answer was lost did reach the server.
 */
export function useVideoTranslation({
  onRefresh,
}: UseVideoTranslationOptions = {}) {
  const translate = useTranslations('common.videoCreativeActions.translate');
  const locale = useLocale();
  const { getVideosService } = useIngredientServices();
  const { isAwaitingVersions, refreshWhenVersionsReady } =
    useVideoVersionRefresh({ onRefresh });
  const unansweredKeysRef = useRef(new Map<string, string>());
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
      const unansweredKeys = unansweredKeysRef.current;
      const idempotencyKey = unansweredKeys.get(picks) ?? crypto.randomUUID();
      unansweredKeys.set(picks, idempotencyKey);

      try {
        const service = (await getVideosService()) as VideosService;
        const { unconfirmedIds, versions } = await service.postTranslate(id, {
          idempotencyKey,
          languages,
        });
        unansweredKeys.delete(picks);
        logger.info(`${url} success`);

        const languageNames = new Intl.DisplayNames([locale], {
          type: 'language',
        });
        const listLanguages = (codes: ContentLanguage[]) =>
          new Intl.ListFormat(locale).format(
            codes.map((code) => languageNames.of(code) ?? code),
          );
        const languagesOf = (items: typeof versions) =>
          languages.filter((language) =>
            items.some((version) => version.language === language),
          );
        const started = languagesOf(versions);
        const refused = languages.filter(
          (language) => !started.includes(language),
        );
        const unconfirmed = languagesOf(
          versions.filter(({ id: versionId }) =>
            unconfirmedIds.includes(versionId),
          ),
        );
        const count = versions.length - unconfirmedIds.length;

        if (refused.length > 0) {
          notifications.warning(
            translate('partial', { count, languages: listLanguages(refused) }),
          );
        } else if (count > 0) {
          notifications.success(translate('started', { count }));
        }
        if (unconfirmed.length > 0) {
          notifications.warning(
            translate('unconfirmed', { languages: listLanguages(unconfirmed) }),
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
