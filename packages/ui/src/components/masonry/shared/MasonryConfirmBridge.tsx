'use client';
import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type { IVideoRepostVariantParams } from '@genfeedai/contracts/interfaces/components/video-operations.interface';
import type {
  UpscaleConfirmData,
  VideoUpscaleSelection,
} from '@genfeedai/hooks/ui/ingredient/use-enhance-upscale/use-enhance-upscale';
import type {
  VideoExtendConfirmData,
  VideoExtendSelection,
} from '@genfeedai/hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions';
import UsageCostNote from '@ui/feedback/usage-cost-note/UsageCostNote';
import VideoTransformPopover from '@ui/masonry/shared/VideoTransformPopover';
import VideoTranslatePopover from '@ui/masonry/shared/VideoTranslatePopover';
import RepostVariantControls, {
  getDefaultRepostVariantSelection,
  hasRepostVariantChange,
  toRepostVariantParams,
} from '@ui/modals/ingredients/RepostVariantControls';
import VideoExtendConfirmControls, {
  getDefaultVideoExtendSelection,
} from '@ui/modals/ingredients/VideoExtendConfirmControls';
import VideoUpscaleConfirmControls, {
  getDefaultVideoUpscaleSelection,
} from '@ui/modals/ingredients/VideoUpscaleConfirmControls';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

export interface MasonryConfirmBridgeProps {
  upscaleConfirmData: UpscaleConfirmData | null;
  executeUpscale: (selection?: VideoUpscaleSelection) => Promise<void>;
  clearUpscaleConfirm: () => void;
  extendConfirmData?: VideoExtendConfirmData | null;
  executeExtend?: (selection: VideoExtendSelection) => Promise<void>;
  clearExtendConfirm?: () => void;
  repostVariantIngredient?: IIngredient | null;
  executeRepostVariant?: (params: IVideoRepostVariantParams) => Promise<void>;
  clearRepostVariant?: () => void;
  translateIngredient?: IIngredient | null;
  executeTranslate?: (languages: ContentLanguage[]) => Promise<void>;
  clearTranslate?: () => void;
}

const confirmationKeys = new WeakMap<object, number>();
let lastConfirmationKey = 0;

/**
 * A key per confirmation object, so a replacement for the same ingredient
 * (a fresh quote, a second click) remounts the pickers with its own options.
 */
function getConfirmationKey(confirmation: object): number {
  const known = confirmationKeys.get(confirmation);
  if (known !== undefined) {
    return known;
  }
  lastConfirmationKey += 1;
  confirmationKeys.set(confirmation, lastConfirmationKey);
  return lastConfirmationKey;
}

interface UpscalePopoverProps {
  data: UpscaleConfirmData;
  execute: (selection?: VideoUpscaleSelection) => Promise<void>;
  clear: () => void;
}

function UpscalePopover({ data, execute, clear }: UpscalePopoverProps) {
  const translate = useTranslations('common.videoCreativeActions.upscale');
  const { accessState } = useAccessState();
  const modelOptions = data.videoModelOptions ?? [];
  const [selection, setSelection] = useState(() =>
    getDefaultVideoUpscaleSelection(modelOptions),
  );
  // A selection with a null cost is still waiting on (or failed) its quote.
  const cost = selection ? selection.cost : data.cost;
  const isQuoted = cost !== null && cost !== undefined;

  return (
    <VideoTransformPopover
      anchorIngredientId={data.ingredient?.id}
      confirmLabel={translate('confirmAction')}
      dialogLabel={translate('dialogLabel')}
      isConfirmDisabled={!isQuoted}
      onClose={clear}
      onConfirm={async () => {
        await execute(selection);
        clear();
      }}
    >
      {modelOptions.length > 0 ? (
        <VideoUpscaleConfirmControls
          modelOptions={modelOptions}
          onChange={setSelection}
          videoId={data.ingredient?.id ?? ''}
        />
      ) : null}
      <UsageCostNote
        credits={cost ?? null}
        remaining={accessState?.creditsBalance ?? null}
      />
    </VideoTransformPopover>
  );
}

interface ExtendPopoverProps {
  data: VideoExtendConfirmData;
  execute: (selection: VideoExtendSelection) => Promise<void>;
  clear: () => void;
}

function ExtendPopover({ data, execute, clear }: ExtendPopoverProps) {
  const translate = useTranslations('common.videoCreativeActions.extend');
  const { accessState } = useAccessState();
  const [selection, setSelection] = useState(() =>
    getDefaultVideoExtendSelection(data.modelOptions),
  );

  return (
    <VideoTransformPopover
      anchorIngredientId={data.ingredient?.id}
      confirmLabel={translate('confirmAction')}
      dialogLabel={translate('dialogLabel')}
      isConfirmDisabled={!selection}
      onClose={clear}
      onConfirm={async () => {
        if (!selection) {
          return;
        }
        await execute(selection);
        clear();
      }}
    >
      <VideoExtendConfirmControls
        modelOptions={data.modelOptions}
        onChange={setSelection}
      />
      <UsageCostNote
        credits={selection?.cost ?? null}
        remaining={accessState?.creditsBalance ?? null}
      />
    </VideoTransformPopover>
  );
}

interface RepostVariantPopoverProps {
  ingredient: IIngredient;
  execute: (params: IVideoRepostVariantParams) => Promise<void>;
  clear: () => void;
}

function RepostVariantPopover({
  ingredient,
  execute,
  clear,
}: RepostVariantPopoverProps) {
  const translate = useTranslations(
    'common.videoCreativeActions.repostVariant',
  );
  const [selection, setSelection] = useState(getDefaultRepostVariantSelection);
  const count = Object.values(selection).filter(Boolean).length;

  return (
    <VideoTransformPopover
      anchorIngredientId={ingredient.id}
      confirmLabel={translate('confirmAction', { count })}
      dialogLabel={translate('dialogLabel')}
      isConfirmDisabled={!hasRepostVariantChange(selection)}
      onClose={clear}
      onConfirm={async () => {
        await execute(toRepostVariantParams(selection));
        clear();
      }}
    >
      <RepostVariantControls onChange={setSelection} selection={selection} />
    </VideoTransformPopover>
  );
}

/**
 * Opens the video upscale, extend, repost variant and translate pickers inline,
 * next to the tile they act on. Upscale and extend say what they cost only when the
 * job is large or more than is left. Image upscale and enhance start without any picker.
 * Used by both MasonryImage and MasonryVideo
 */
export default function MasonryConfirmBridge({
  upscaleConfirmData,
  executeUpscale,
  clearUpscaleConfirm,
  extendConfirmData,
  executeExtend,
  clearExtendConfirm,
  repostVariantIngredient,
  executeRepostVariant,
  clearRepostVariant,
  translateIngredient,
  executeTranslate,
  clearTranslate,
}: MasonryConfirmBridgeProps) {
  if (upscaleConfirmData) {
    return (
      <UpscalePopover
        key={getConfirmationKey(upscaleConfirmData)}
        data={upscaleConfirmData}
        execute={executeUpscale}
        clear={clearUpscaleConfirm}
      />
    );
  }

  if (extendConfirmData && executeExtend && clearExtendConfirm) {
    return (
      <ExtendPopover
        key={getConfirmationKey(extendConfirmData)}
        data={extendConfirmData}
        execute={executeExtend}
        clear={clearExtendConfirm}
      />
    );
  }

  if (repostVariantIngredient && executeRepostVariant && clearRepostVariant) {
    return (
      <RepostVariantPopover
        key={repostVariantIngredient.id}
        ingredient={repostVariantIngredient}
        execute={executeRepostVariant}
        clear={clearRepostVariant}
      />
    );
  }

  if (translateIngredient && executeTranslate && clearTranslate) {
    return (
      <VideoTranslatePopover
        key={translateIngredient.id}
        ingredient={translateIngredient}
        execute={executeTranslate}
        clear={clearTranslate}
      />
    );
  }

  return null;
}
