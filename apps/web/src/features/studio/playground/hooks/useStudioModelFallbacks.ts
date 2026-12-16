'use client';

import type { SavedGenerationModel } from '@genfeedai/agent/utils/generation-model-choice.util';
import { RouterPriority } from '@genfeedai/contracts';
import type { AgentStudioHandoffPayload } from '@genfeedai/contracts/interfaces';
import { isAutoStudioModelKey } from '@genfeedai/pricing';
import { AUTO_MODEL_OPTION_VALUE } from '@ui/dropdowns/model-selector/model-selector.constants';
import { useEffect } from 'react';
import { useAdvancedModePreference } from '@/features/studio/hooks/use-advanced-mode-preference/use-advanced-mode-preference';
import type { StudioPlaygroundCapabilities } from '@/features/studio/playground/types';
import type { StudioWorkspaceScope } from '@/features/studio/props/studio-playground-workspace.props';

export interface UseStudioModelFallbacksParams
  extends Pick<
    StudioWorkspaceScope,
    'models' | 'notificationsService' | 'settings' | 'type' | 'updateSettings'
  > {
  capabilities: StudioPlaygroundCapabilities;
  handoffPayload: AgentStudioHandoffPayload | null;
  isModelCatalogReady: boolean;
  /** The saved default that takes over once the stored pick is released. */
  savedModel: SavedGenerationModel | undefined;
}

/**
 * Keeps the saved model pick honest: Auto when Advanced is off, and a
 * fallback (with a notice) when the saved model left the organization's
 * catalog. Auto also drops the logo and headline, whose controls it hides.
 */
export function useStudioModelFallbacks({
  capabilities,
  handoffPayload,
  isModelCatalogReady,
  models,
  notificationsService,
  savedModel,
  settings,
  type,
  updateSettings,
}: UseStudioModelFallbacksParams) {
  // Auto (Advanced off) hides model choice and always routes for top quality,
  // so a concrete pick or priority saved earlier must not keep applying
  // unseen. An Agent handoff's pick is kept.
  const { isAdvancedMode, isLoaded: isAdvancedModeLoaded } =
    useAdvancedModePreference();
  // use-effect-audit: ignore writes the Auto model pick through the host settings callback
  useEffect(() => {
    if (
      !isAdvancedModeLoaded ||
      isAdvancedMode ||
      !capabilities.hasModelSelection ||
      handoffPayload ||
      // Editing has a contractual default (Ideogram 4.5). Choosing Auto there
      // is a deliberate, Advanced choice, never what simple mode implies.
      type === 'image-edit' ||
      (isAutoStudioModelKey(settings.modelKey) &&
        settings.prioritize === RouterPriority.QUALITY)
    ) {
      return;
    }
    updateSettings({
      modelKey: AUTO_MODEL_OPTION_VALUE,
      prioritize: RouterPriority.QUALITY,
    });
  }, [
    capabilities.hasModelSelection,
    handoffPayload,
    isAdvancedMode,
    isAdvancedModeLoaded,
    settings.modelKey,
    settings.prioritize,
    type,
    updateSettings,
  ]);

  // The logo and headline controls are Advanced only. Left set, they would keep
  // being laid over every new picture with nothing on screen to turn them off.
  // use-effect-audit: ignore clears the hidden brand layer through the host settings callback
  useEffect(() => {
    if (
      !isAdvancedModeLoaded ||
      isAdvancedMode ||
      !(settings.brandLayerHeadline || settings.brandLayerLogo)
    ) {
      return;
    }
    updateSettings({ brandLayerHeadline: '', brandLayerLogo: false });
  }, [
    isAdvancedMode,
    isAdvancedModeLoaded,
    settings.brandLayerHeadline,
    settings.brandLayerLogo,
    updateSettings,
  ]);

  // A persisted model pick can outlive the org's catalog (model disabled or
  // retired). Fall back to Auto once this type's catalog has actually loaded
  // instead of showing "Model unavailable" and blocking Generate.
  // use-effect-audit: ignore writes the fallback model pick through the host settings callback and notifies
  useEffect(() => {
    if (
      !isModelCatalogReady ||
      !capabilities.hasModelSelection ||
      isAutoStudioModelKey(settings.modelKey) ||
      models.some((model) => model.key === settings.modelKey)
    ) {
      return;
    }
    // An editor the org no longer offers falls back to its own editing default
    // before Auto, so the selection keeps naming a model.
    const fallbackEditor =
      type === 'image-edit'
        ? (models.find((model) => model.isDefault) ?? models[0])
        : undefined;
    const savedRow = models.find((model) => model.key === savedModel?.modelKey);
    const replacement = savedRow ?? fallbackEditor;
    updateSettings({
      modelKey: savedRow
        ? AUTO_MODEL_OPTION_VALUE
        : (fallbackEditor?.key ?? AUTO_MODEL_OPTION_VALUE),
    });
    notificationsService.info(
      replacement
        ? `Your saved model is no longer available — Studio switched to ${replacement.label}.`
        : 'Your saved model is no longer available — Studio switched to Auto.',
    );
  }, [
    capabilities.hasModelSelection,
    isModelCatalogReady,
    models,
    notificationsService,
    savedModel?.modelKey,
    settings.modelKey,
    type,
    updateSettings,
  ]);
}
