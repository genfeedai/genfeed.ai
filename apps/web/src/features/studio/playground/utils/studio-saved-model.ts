import { findSavedGenerationModel } from '@genfeedai/agent/utils/generation-model-choice.util';
import {
  isGenerationChoiceType,
  resolveGenerationChoice,
} from '@genfeedai/contracts/constants';
import type { IModel } from '@genfeedai/contracts/interfaces';
import type { StudioPlaygroundSettings } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import {
  getDefaultVideoResolution,
  resolveModelDefaultResolution,
} from '@genfeedai/helpers/media/video-resolution/video-resolution.helper';
import { isAutoStudioModelKey } from '@genfeedai/pricing';
import { pinStudioSettingsToModel } from '@/features/studio/playground/utils/studio-pinned-model';
import { getStudioResolutions } from '@/features/studio/playground/utils/studio-playground-settings';
import type { StudioSavedModelParams } from '@/features/studio/props/studio-saved-model.props';

/**
 * The saved default for this type, or undefined when none applies. Until the
 * catalog has loaded the default is taken at its word, so a run started early
 * never goes to Auto instead.
 */
function findStudioSavedModel({
  brand,
  hasImageInput,
  isModelCatalogReady,
  models,
  organization,
  personal,
  type,
}: Omit<StudioSavedModelParams, 'isAdvancedMode' | 'settings' | 'sources'>) {
  return type === 'avatar'
    ? undefined
    : findSavedGenerationModel({
        brand,
        generationType: type,
        hasStartFrame: hasImageInput,
        models: isModelCatalogReady ? models : undefined,
        organization,
        personal,
      });
}

/**
 * The logo and headline controls show in Advanced only. Left set, they would
 * keep being laid over every picture with nothing on screen to turn them off.
 */
function withoutBrandLayer(
  settings: StudioPlaygroundSettings,
): StudioPlaygroundSettings {
  return settings.brandLayerHeadline || settings.brandLayerLogo
    ? { ...settings, brandLayerHeadline: '', brandLayerLogo: false }
    : settings;
}

/**
 * The settings with a model the user did not pick by key. Fixed controls follow
 * that model; a resolution the user set stays when the model offers it.
 */
function withStudioModel(
  { models, sources, type }: StudioSavedModelParams,
  settings: StudioPlaygroundSettings,
  modelKey: string,
): StudioPlaygroundSettings {
  const effective = pinStudioSettingsToModel(settings, modelKey);
  if (type !== 'video') return effective;

  const model: IModel | undefined = models.find((row) => row.key === modelKey);
  const isResolutionKept =
    sources.resolution === 'user' &&
    getStudioResolutions(type, modelKey, model).some(
      ({ value }) => value === settings.resolution,
    );
  if (isResolutionKept) return effective;
  return {
    ...effective,
    resolution:
      (model
        ? resolveModelDefaultResolution(model)
        : getDefaultVideoResolution(modelKey)) ?? '',
  };
}

/**
 * The settings Studio quotes and runs. A picked result (Draft, HD) becomes the
 * model Genfeed recommends for it today, and a model the user picked stands;
 * with neither, the saved default takes the place of the stored value. Nothing
 * is written back, so a later recommendation or default still applies.
 */
export function resolveStudioSavedModel(params: StudioSavedModelParams) {
  const { hasImageInput, isAdvancedMode, models, sources, type } = params;
  const { modelChoice, ...settings } = isAdvancedMode
    ? params.settings
    : withoutBrandLayer(params.settings);
  const savedModel = findStudioSavedModel(params);
  // Simple mode hides the choice, so it must not keep applying unseen.
  const choiceModel =
    isAdvancedMode && modelChoice && isGenerationChoiceType(type)
      ? resolveGenerationChoice(type, modelChoice, models, { hasImageInput })
      : undefined;
  if (choiceModel) {
    return {
      appliedModel: undefined,
      savedModel,
      settings: withStudioModel(params, settings, choiceModel.key),
    };
  }

  const isAuto = isAutoStudioModelKey(settings.modelKey);
  // Simple mode hides the model choice, so an Auto picked earlier in Advanced
  // must not keep applying unseen. A preset that names no model chose none.
  const isChosen =
    (sources.modelKey === 'user' && (!isAuto || isAdvancedMode)) ||
    (sources.modelKey === 'preset' && !isAuto);
  if (!savedModel || isChosen) {
    return { appliedModel: undefined, savedModel, settings };
  }
  return {
    appliedModel: savedModel,
    savedModel,
    settings: withStudioModel(params, settings, savedModel.modelKey),
  };
}
