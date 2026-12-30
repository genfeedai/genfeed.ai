'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { IngredientCategory } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type { TrendItem } from '@genfeedai/props/trends/trends-page.props';
import { TrendsService } from '@genfeedai/services/social/trends.service';
import { resolveIngredientAspectRatio } from '@genfeedai/utils/media/ingredient-aspect-ratio.util';
import {
  getIngredientPreviewUrl,
  isPlaceholderPreviewUrl,
} from '@genfeedai/utils/media/ingredient-preview.util';
import { isVideoIngredient } from '@genfeedai/utils/media/ingredient-type.util';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { IngredientsService } from '@services/content/ingredients.service';
import type {
  AgentStartOutput,
  AgentStartTrend,
  Unshaped,
} from '@/features/agents/props/agent-start-screen.props';
import { withPictureShapes } from './picture-shape.util';

/** At most this many of each, so the samples keep a place. */
const ROW_LIMIT = 4;
/** Read a few more than that: some have no prompt or no picture. */
const OUTPUT_READ_LIMIT = 16;
const OUTPUT_CATEGORIES = [IngredientCategory.IMAGE, IngredientCategory.VIDEO];
const STALE_TIME_MS = 60_000;
/**
 * YouTube's 4:3 files are the wide picture between black bars, and this shape
 * from the middle cuts exactly the bars.
 */
const YOUTUBE_SHAPE = { aspectRatio: '16 / 9', focus: 'center' };
const NO_OUTPUTS: AgentStartOutput[] = [];
const NO_TRENDS: AgentStartTrend[] = [];

/** A video's own file; none once it has expired or while it is not ready. */
function getVideoUrl(ingredient: IIngredient): string | undefined {
  const url = ingredient.ingredientUrl;
  return isVideoIngredient(ingredient) &&
    !ingredient.storageExpiredAt &&
    url &&
    !isPlaceholderPreviewUrl(url)
    ? url
    : undefined;
}

/** The newest outputs that have both a real picture and their own prompt. */
export function pickStartOutputs(
  ingredients: readonly IIngredient[],
): Unshaped<AgentStartOutput>[] {
  const byPrompt = new Map<string, Unshaped<AgentStartOutput>>();
  for (const ingredient of ingredients) {
    const pictureUrl = getIngredientPreviewUrl(ingredient);
    // What the person typed reads better than the enhanced rewrite.
    const typed =
      typeof ingredient.prompt === 'object'
        ? ingredient.prompt?.original
        : undefined;
    const prompt = (typed || ingredient.promptText)?.trim();
    if (
      pictureUrl &&
      !isPlaceholderPreviewUrl(pictureUrl) &&
      prompt &&
      !byPrompt.has(prompt)
    ) {
      byPrompt.set(prompt, {
        aspectRatio: resolveIngredientAspectRatio(ingredient),
        id: ingredient.id,
        pictureUrl,
        prompt,
        videoUrl: getVideoUrl(ingredient),
      });
    }
  }
  return [...byPrompt.values()].slice(0, ROW_LIMIT);
}

/** The trends that come with a preview of their own. */
export function pickStartTrends(
  trends: readonly TrendItem[],
): Unshaped<AgentStartTrend>[] {
  return trends
    .flatMap(({ id, metadata, platform, sourcePreview, topic }) => {
      const pictureUrl =
        metadata?.thumbnailUrl ||
        sourcePreview?.find((source) => source.thumbnailUrl)?.thumbnailUrl;
      const shape = platform === 'youtube' ? YOUTUBE_SHAPE : undefined;
      return pictureUrl && topic ? [{ ...shape, id, pictureUrl, topic }] : [];
    })
    .slice(0, ROW_LIMIT);
}

/** The brand's own pictures for Start here: its outputs and current trends. */
export function useAgentStartMedia() {
  const { brandId } = useBrand();
  const outputs = useAuthedQuery<IngredientsService, AgentStartOutput[]>({
    queryFn: async (service, signal) => {
      const page = await service.findAllPage(
        {
          categories: OUTPUT_CATEGORIES,
          ...(brandId ? { brandId } : { allBrands: true }),
          limit: OUTPUT_READ_LIMIT,
          sort: 'createdAt: -1',
        },
        signal,
      );
      return withPictureShapes(pickStartOutputs(page.items));
    },
    queryKey: ['agent-start-outputs', brandId || null],
    service: (token: string) => IngredientsService.getInstance(token),
    staleTime: STALE_TIME_MS,
  });
  const trends = useAuthedQuery<TrendsService, AgentStartTrend[]>({
    queryFn: async (service, signal) => {
      const response = await service.getTrendsDiscovery({
        ...(brandId ? { brandId } : {}),
        signal,
      });
      return withPictureShapes(pickStartTrends(response.trends ?? []));
    },
    queryKey: ['agent-start-trends', brandId || null],
    service: (token: string) => TrendsService.getInstance(token),
    staleTime: STALE_TIME_MS,
  });

  return {
    isLoading: outputs.isLoading || trends.isLoading,
    outputs: outputs.data ?? NO_OUTPUTS,
    trends: trends.data ?? NO_TRENDS,
  };
}
