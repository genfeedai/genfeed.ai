'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import type {
  AvatarFinishInput,
  AvatarFinishVideo,
  SpeechWord,
} from '@genfeedai/contracts/interfaces';
import { isAvatarVideoIngredient } from '@genfeedai/helpers/media/ingredient-type.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { IngredientsService } from '@services/content/ingredients.service';
import { HeyGenService } from '@services/ingredients/heygen.service';
import { useMemo } from 'react';
import { useAuthorizedMediaUrls } from '@/features/studio/hooks/use-authorized-media-urls';
import { loadStudioGalleryIngredients } from '@/features/studio/playground/utils/studio-playground-gallery';

const NO_WORDS: readonly SpeechWord[] = [];

export interface UseAvatarFinishReturn {
  shots: NonNullable<AvatarFinishInput['shots']>;
  hasLoadFailed: boolean;
  /** `failed` and `empty` leave only the original take to choose. */
  speech: 'empty' | 'failed' | 'loading' | 'ready';
  retrySpeech: () => void;
  video: AvatarFinishVideo | undefined;
  words: readonly SpeechWord[];
}

/** A finished avatar video and the words spoken in it, with their times. */
export function useAvatarFinish(avatarId: string): UseAvatarFinishReturn {
  const { organizationId, brandId } = useBrand();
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
  const library = useAuthedQuery({
    enabled: Boolean(ingredient && brandId && organizationId),
    queryKey: [
      'avatar-finish',
      'library',
      organizationId ?? null,
      brandId ?? null,
    ],
    service: (token: string) => IngredientsService.getInstance(token),
    queryFn: async (service, signal) => {
      const pages = await Promise.all(
        (['video', 'image'] as const).map((filter) =>
          loadStudioGalleryIngredients(service, brandId, filter, signal),
        ),
      );
      return pages
        .flat()
        .filter(
          (asset) =>
            asset.brandId === brandId &&
            (!asset.organizationId ||
              asset.organizationId === organizationId) &&
            !asset.isDeleted &&
            [
              IngredientStatus.GENERATED,
              IngredientStatus.UPLOADED,
              IngredientStatus.VALIDATED,
            ].includes(asset.status) &&
            (asset.category === IngredientCategory.IMAGE ||
              (asset.category === IngredientCategory.VIDEO &&
                asset.metadataDuration >= 1)),
        );
    },
  });
  const candidates = useMemo(() => {
    const tokens = (text: string) =>
      new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu));
    const script = tokens(
      speechQuery.data?.words.map((word) => word.text).join(' ') ?? '',
    );
    return (library.data ?? [])
      .map((asset) => {
        const terms = tokens(
          [
            asset.metadataLabel,
            asset.metadataDescription,
            asset.promptText,
          ].join(' '),
        );
        return {
          asset,
          score: [...terms].filter((term) => script.has(term)).length,
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map(({ asset }) => asset);
  }, [library.data, speechQuery.data]);
  const urls = useAuthorizedMediaUrls(
    Object.fromEntries(
      [...candidates, ...(ingredient ? [ingredient] : [])].map((asset) => [
        asset.id,
        asset,
      ]),
    ),
  );
  const shots = useMemo(
    () =>
      candidates.flatMap((asset) => {
        const url = urls[asset.id];
        return url
          ? [
              {
                id: asset.id,
                url,
                durationSeconds:
                  asset.category === IngredientCategory.VIDEO
                    ? asset.metadataDuration
                    : undefined,
              },
            ]
          : [];
      }),
    [candidates, urls],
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
    shots,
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
