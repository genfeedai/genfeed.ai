'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import type {
  AvatarFinishVideo,
  SpeechWord,
} from '@genfeedai/contracts/interfaces';
import { isAvatarVideoIngredient } from '@genfeedai/helpers/media/ingredient-type.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { IngredientsService } from '@services/content/ingredients.service';
import { HeyGenService } from '@services/ingredients/heygen.service';
import { useMemo } from 'react';
import { useAuthorizedMediaUrls } from '@/features/studio/hooks/use-authorized-media-urls';

const NO_WORDS: readonly SpeechWord[] = [];

export interface UseAvatarFinishReturn {
  hasLoadFailed: boolean;
  /** `failed` and `empty` leave only the original take to choose. */
  speech: 'empty' | 'failed' | 'loading' | 'ready';
  retrySpeech: () => void;
  video: AvatarFinishVideo | undefined;
  words: readonly SpeechWord[];
}

/** A finished avatar video and the words spoken in it, with their times. */
export function useAvatarFinish(avatarId: string): UseAvatarFinishReturn {
  const { organizationId } = useBrand();
  const isReady = Boolean(organizationId);
  const ingredientQuery = useAuthedQuery({
    isReady,
    queryFn: async (service, signal) =>
      (await service.findByIds([avatarId], signal)).find(
        (candidate) =>
          candidate.id === avatarId && isAvatarVideoIngredient(candidate),
      ) ?? null,
    queryKey: ['avatar-finish', 'video', organizationId ?? null, avatarId],
    service: (token: string) => IngredientsService.getInstance(token),
  });
  const ingredient = ingredientQuery.data ?? undefined;
  // The words never change once read, and the first read may transcribe.
  const speechQuery = useAuthedQuery({
    enabled: Boolean(ingredient),
    isReady,
    queryFn: (service, signal) => service.fetchSpeech(avatarId, signal),
    queryKey: ['avatar-finish', 'speech', organizationId ?? null, avatarId],
    retry: false,
    service: (token: string) => HeyGenService.getInstance(token),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const urls = useAuthorizedMediaUrls(
    ingredient ? { [avatarId]: ingredient } : {},
  );
  const url = urls[avatarId];
  const words = speechQuery.data?.words ?? NO_WORDS;

  // Stable while its values are, so the timeline is not rebuilt each render.
  const video = useMemo<AvatarFinishVideo | undefined>(
    () =>
      ingredient && url
        ? {
            durationSeconds: Math.max(
              ingredient.metadataDuration,
              words.at(-1)?.endSeconds ?? 0,
            ),
            height: ingredient.metadataHeight,
            id: avatarId,
            url,
            width: ingredient.metadataWidth,
          }
        : undefined,
    [avatarId, ingredient, url, words],
  );

  return {
    hasLoadFailed: ingredientQuery.isError || ingredientQuery.data === null,
    retrySpeech: () => {
      void speechQuery.refetch();
    },
    speech: speechQuery.isFetching
      ? 'loading'
      : speechQuery.isError
        ? 'failed'
        : !speechQuery.data
          ? 'loading'
          : words.length > 0
            ? 'ready'
            : 'empty',
    video,
    words,
  };
}
