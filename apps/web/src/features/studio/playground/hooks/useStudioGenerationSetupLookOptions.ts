'use client';

import type { IModel } from '@genfeedai/contracts/interfaces';
import { useElements } from '@hooks/data/elements/use-elements/use-elements';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { PRESET_TO_TEMPLATE_MAP } from '@/features/studio/playground/utils/generation-payloads';
import { groupCameraOptions } from '@/features/studio/playground/utils/group-camera-options';
import { getStudioResolutions } from '@/features/studio/playground/utils/studio-playground-settings';
import { getStudioPlaygroundTypeConfig } from '@/features/studio/playground/utils/studio-playground-types';
import type { GenerationSetupLookOptions } from '@/features/studio/props/generation-setup.props';
import type { StudioPlaygroundType } from '../types';

interface LookElement {
  description?: string;
  thumbnailUrl?: string;
  isPlatformDefault?: boolean;
  key: string;
  label: string;
}

interface LookDropdownOption {
  description?: string;
  thumbnailUrl?: string;
  isPlatformDefault?: boolean;
  key: string;
  label: string;
}

function toDropdownOptions(
  items: readonly LookElement[],
): LookDropdownOption[] {
  return items.map((item) => ({
    description: item.description,
    thumbnailUrl: item.thumbnailUrl,
    isPlatformDefault: item.isPlatformDefault,
    key: item.key,
    label: item.label,
  }));
}

/** `'product-photo'` → `'Product Photo'` — no catalog of hand-written labels to keep in sync. */
function titleCaseFromPresetKey(presetKey: string): string {
  return presetKey
    .split('-')
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : word))
    .join(' ');
}

/**
 * `promptTemplate` options are the Studio preset keys `buildBaseGenerationPayload`
 * already knows how to translate into a `ContentTemplateKey` — never the
 * enum values themselves, since `settings.promptTemplate` travels as the
 * short preset key until that payload builder maps it.
 */
function getPromptTemplateOptions(
  type: StudioPlaygroundType,
): LookDropdownOption[] {
  const prefix =
    type === 'video'
      ? 'content.video.'
      : type === 'image'
        ? 'content.image.'
        : null;

  if (!prefix) {
    return [];
  }

  return Object.entries(PRESET_TO_TEMPLATE_MAP)
    .filter(([, templateKey]) => (templateKey as string).startsWith(prefix))
    .map(([presetKey]) => ({
      key: presetKey,
      label: titleCaseFromPresetKey(presetKey),
    }));
}

/**
 * Assembles `GenerationSetupPopoverProps['lookOptions']` for Studio.
 *
 * `GenerationSetupLookSection` renders nothing for a field with no options,
 * so every Look field Studio can actually submit (per `capabilities.hasLook`
 * in `buildStudioPromptData`) needs real option data here — otherwise the
 * whole Look tab silently disappears for image/video.
 */
export function useStudioGenerationSetupLookOptions(
  type: StudioPlaygroundType,
  modelKey: string,
  model?: Pick<IModel, 'defaultResolution' | 'key' | 'resolutions'>,
): GenerationSetupLookOptions {
  const { capabilities } = getStudioPlaygroundTypeConfig(type);
  const translate = useTranslations('agent.generationSetup');
  const { cameraMovements, cameras, lenses, lightings, moods, scenes, styles } =
    useElements({ type: type === 'video' || type === 'image' ? type : 'all' });

  return useMemo(() => {
    if (!capabilities.hasLook) {
      return {};
    }

    const resolutionOptions = getStudioResolutions(type, modelKey, model).map(
      (option) => ({ key: option.value, label: option.label }),
    );

    return {
      camera: groupCameraOptions(toDropdownOptions(cameras), {
        angle: translate('cameraGroupAngle'),
        lens: translate('cameraGroupLens'),
        shotSize: translate('cameraGroupShotSize'),
      }),
      // Camera movement only ever reaches the payload for video — see
      // `buildVideoPayload` — so image never offers it, matching
      // `buildStudioLookPayload`'s Preset gating.
      cameraMovement:
        type === 'video' ? toDropdownOptions(cameraMovements) : undefined,
      lens: toDropdownOptions(lenses),
      lighting: toDropdownOptions(lightings),
      mood: toDropdownOptions(moods),
      promptTemplate: getPromptTemplateOptions(type),
      resolution: resolutionOptions.length > 0 ? resolutionOptions : undefined,
      scene: toDropdownOptions(scenes),
      style: toDropdownOptions(styles),
    };
  }, [
    capabilities.hasLook,
    cameraMovements,
    cameras,
    lenses,
    lightings,
    model,
    modelKey,
    moods,
    scenes,
    styles,
    translate,
    type,
  ]);
}
