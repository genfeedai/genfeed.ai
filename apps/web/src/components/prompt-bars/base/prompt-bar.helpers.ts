import { IngredientCategory, ModelCategory } from '@genfeedai/contracts';
import type {
  IAsset,
  IIngredient,
  IModel,
} from '@genfeedai/contracts/interfaces';
import type { MediaReference } from '@genfeedai/contracts/interfaces/components/media-reference.interface';
import type { PromptBarAttachedAsset } from '@genfeedai/props/studio/prompt-bar.props';

export const EMPTY_ARRAY: never[] = [];

/**
 * Prompt textarea grows from one line to five (text-sm leading-5 = 20px per
 * line + 16px vertical padding), then scrolls — Cursor-style composer input.
 */
export const PROMPT_BAR_TEXTAREA_MAX_HEIGHT = 116;

export function resizeTextarea(
  textarea: HTMLTextAreaElement | null,
  maxHeight: number,
): void {
  if (!textarea) {
    return;
  }
  Object.assign(textarea.style, { height: 'auto' });

  if (textarea.scrollHeight > maxHeight) {
    Object.assign(textarea.style, {
      height: `${maxHeight}px`,
      overflowY: 'auto',
    });
  } else {
    Object.assign(textarea.style, {
      height: `${textarea.scrollHeight}px`,
      overflowY: 'hidden',
    });
  }
}

function toAttachedPromptAsset(
  asset: MediaReference,
  role: 'reference' | 'startFrame' | 'endFrame',
  source: 'upload' | 'library',
): PromptBarAttachedAsset {
  return {
    id: asset.id,
    kind: 'image',
    name:
      ('title' in asset && typeof asset.title === 'string' && asset.title) ||
      ('name' in asset && typeof asset.name === 'string' && asset.name) ||
      undefined,
    previewUrl:
      ('ingredientUrl' in asset && typeof asset.ingredientUrl === 'string'
        ? asset.ingredientUrl
        : undefined) || undefined,
    role,
    source,
  };
}

export function normalizeUploadedReference(
  uploaded: IIngredient | IAsset,
): MediaReference | null {
  if (!uploaded?.id) {
    return null;
  }

  return {
    id: uploaded.id,
    ingredientUrl:
      'ingredientUrl' in uploaded && typeof uploaded.ingredientUrl === 'string'
        ? uploaded.ingredientUrl
        : undefined,
    metadataHeight:
      'metadataHeight' in uploaded &&
      typeof uploaded.metadataHeight === 'number'
        ? uploaded.metadataHeight
        : undefined,
    metadataWidth:
      'metadataWidth' in uploaded && typeof uploaded.metadataWidth === 'number'
        ? uploaded.metadataWidth
        : undefined,
    name:
      'name' in uploaded && typeof uploaded.name === 'string'
        ? uploaded.name
        : undefined,
    title:
      'title' in uploaded && typeof uploaded.title === 'string'
        ? uploaded.title
        : undefined,
  };
}

export function resolveCrunQuoteLabel(params: {
  hasCrunSelection: boolean;
  isCrunVideo: boolean;
  quote: {
    billingMode?: string | null;
    credits?: number | null;
    isAvailable?: boolean;
  } | null;
  reasonCode: string | null;
  status: string;
  translate: (key: string, values?: Record<string, string | number>) => string;
}): string | null {
  if (!params.hasCrunSelection) {
    return null;
  }
  if (params.quote?.isAvailable) {
    return params.quote.billingMode === 'byok'
      ? params.translate('byok')
      : params.translate('credits', { credits: params.quote.credits ?? 0 });
  }
  if (params.status === 'pending') {
    return params.translate('quoteLoading');
  }
  if (params.reasonCode) {
    return params.translate(
      `${params.isCrunVideo ? 'videoReasons' : 'reasons'}.${params.reasonCode}`,
    );
  }
  return params.translate(
    params.isCrunVideo ? 'videoQuoteUnavailable' : 'quoteUnavailable',
  );
}

export function buildAttachedPromptAssets(
  references: readonly MediaReference[],
  endFrame: MediaReference | null,
  currentModelCategory: ModelCategory | null,
  referenceSource: string,
): PromptBarAttachedAsset[] {
  const source = referenceSource === 'brand' ? 'library' : 'upload';
  const nextAttachedAssets = references.map((reference) =>
    toAttachedPromptAsset(
      reference,
      currentModelCategory === ModelCategory.VIDEO ? 'startFrame' : 'reference',
      source,
    ),
  );
  if (endFrame) {
    nextAttachedAssets.push(
      toAttachedPromptAsset(endFrame, 'endFrame', source),
    );
  }
  return nextAttachedAssets;
}

export function resolveCurrentModelCategory(
  categoryType: IngredientCategory | undefined,
  models: readonly IModel[],
  normalizedWatchedModels: readonly string[],
): ModelCategory | null {
  switch (categoryType) {
    case IngredientCategory.VIDEO:
      return ModelCategory.VIDEO;
    case IngredientCategory.IMAGE:
      return ModelCategory.IMAGE;
    case IngredientCategory.MUSIC:
      return ModelCategory.MUSIC;
    default: {
      if (normalizedWatchedModels.length === 0) {
        return null;
      }
      const firstModel = models.find(
        (model) => model.key === normalizedWatchedModels[0],
      );
      return firstModel?.category || ModelCategory.VIDEO;
    }
  }
}

export function buildCrunVideoDraft<
  TControls extends {
    aspectRatio?: string;
    contractVersion: string;
    guidanceScale?: number;
    modelKey: string;
    negativePrompt?: string;
    translatePrompt?: boolean;
  },
>(params: {
  duration: number | undefined;
  endFrameId: string | undefined;
  isCrunVideo: boolean;
  prompt: string;
  resolution: string | undefined;
  startFrameId: string | undefined;
  watchedCrunControls: TControls | undefined;
}) {
  const { isCrunVideo, watchedCrunControls } = params;
  if (!isCrunVideo || !watchedCrunControls) {
    return null;
  }
  return {
    aspectRatio: watchedCrunControls.aspectRatio,
    contractVersion: watchedCrunControls.contractVersion,
    duration: params.duration,
    endFrameId: params.endFrameId,
    guidanceScale: watchedCrunControls.guidanceScale,
    modelKey: watchedCrunControls.modelKey,
    negativePrompt: watchedCrunControls.negativePrompt,
    prompt: params.prompt,
    resolution: params.resolution || undefined,
    startFrameId: params.startFrameId,
    translatePrompt: watchedCrunControls.translatePrompt,
  };
}
