'use client';

import { usePostTranslateModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { createPublishingPostsFilterRoute } from '@genfeedai/contracts/constants';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { PostsService } from '@services/content/posts.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { NotificationsService } from '@services/core/notifications.service';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef } from 'react';
import type {
  UsePostTranslationOptions,
  UsePostTranslationResult,
} from '@/features/posts/props/post-translation.props';

/**
 * Asks for languages, saves one linked draft per language, then opens the
 * draft, or the unpublished posts when there are several.
 */
export function usePostTranslation({
  onTranslated,
}: UsePostTranslationOptions = {}): UsePostTranslationResult {
  const { href } = useOrgUrl();
  const router = useRouter();
  const locale = useLocale();
  const translate = useTranslations('ui.modalPostTranslate');
  const { openPostTranslateModal } = usePostTranslateModal();
  const getPostsService = useAuthedService((token: string) =>
    PostsService.getInstance(token),
  );
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );
  const onTranslatedRef = useRef(onTranslated);
  onTranslatedRef.current = onTranslated;

  const openPostTranslation = useCallback(
    (post: IPost) => {
      openPostTranslateModal(
        { id: post.id, label: post.label, language: post.language },
        async (languages) => {
          try {
            const service = await getPostsService();
            const { drafts, failedLanguages } = await service.translate(
              post.id,
              { languages },
            );
            const count = drafts.length;

            if (failedLanguages.length > 0) {
              const names = new Intl.DisplayNames([locale], {
                type: 'language',
              });
              notificationsService.warning(
                translate('partial', {
                  count,
                  languages: new Intl.ListFormat(locale).format(
                    failedLanguages.map((code) => names.of(code) ?? code),
                  ),
                }),
              );
            } else {
              notificationsService.success(translate('created', { count }));
            }

            if (count === 1) {
              router.push(href(getPublishingPostHref(drafts[0].id)));
              return;
            }
            onTranslatedRef.current?.();
            router.push(
              href(
                createPublishingPostsFilterRoute({
                  publicationState: 'not-posted',
                }),
              ),
            );
          } catch (error) {
            notificationsService.error(
              getJsonApiErrorMessage(error, translate('failed')),
            );
            throw error;
          }
        },
      );
    },
    [
      getPostsService,
      href,
      locale,
      notificationsService,
      openPostTranslateModal,
      router,
      translate,
    ],
  );

  return { openPostTranslation };
}
