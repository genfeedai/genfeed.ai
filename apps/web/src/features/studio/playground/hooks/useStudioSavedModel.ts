'use client';

import { hasAudioReferences } from '@genfeedai/contracts/constants';
import { useMemo } from 'react';
import { useAdvancedModePreference } from '@/features/studio/hooks/use-advanced-mode-preference/use-advanced-mode-preference';
import { resolveStudioSavedModel } from '@/features/studio/playground/utils/studio-saved-model';
import type { StudioSavedModelParams } from '@/features/studio/props/studio-saved-model.props';

/**
 * Starts Studio on the member's, brand's or organization's saved default model. Uploads
 * decide which video default applies, and the default decides which uploads
 * are accepted, so audio is accepted when either video default takes it.
 */
export function useStudioSavedModel({
  brand,
  isModelCatalogReady,
  models,
  organization,
  personal,
  settings,
  sources,
  type,
}: Omit<StudioSavedModelParams, 'hasImageInput' | 'isAdvancedMode'>) {
  const { isAdvancedMode } = useAdvancedModePreference();

  return useMemo(() => {
    const resolve = (hasImageInput: boolean) =>
      resolveStudioSavedModel({
        brand,
        hasImageInput,
        isAdvancedMode,
        isModelCatalogReady,
        models,
        organization,
        personal,
        settings,
        sources,
        type,
      });
    const withImage = resolve(true);
    const withoutImage = resolve(false);

    return {
      isAudioAccepted:
        type === 'video' &&
        [withImage, withoutImage].some((resolved) =>
          hasAudioReferences(resolved.settings.modelKey),
        ),
      resolveSavedModel: (hasImageInput: boolean) =>
        hasImageInput ? withImage : withoutImage,
    };
  }, [
    brand,
    isAdvancedMode,
    isModelCatalogReady,
    models,
    organization,
    personal,
    settings,
    sources,
    type,
  ]);
}
