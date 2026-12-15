import type { GenerationModel } from '@genfeedai/agent/services/agent-api.service';
import type { RouterPriority } from '@genfeedai/contracts';
import type { GenerationSetupValues } from '@genfeedai/contracts/interfaces/studio/generation-setup.interface';
import { getGenerationSetup } from '@ui/dropdowns/generation-setup/generation-setup.store';

export interface AgentGenerationPreference {
  /** Whether the shared setup scope has an explicit (`'user'`) model pick. */
  hasModelPreference: boolean;
  model: string;
  outputs: number | null;
  priority: RouterPriority | null;
}

/** Where a generation card's model selector starts. */
export interface GenerationModelChoice {
  isAutoMode: boolean;
  /** Neither the user nor the request named a model or Auto. */
  isUnchosen: boolean;
  modelKey: string;
}

export const AUTO_MODEL_CHOICE: GenerationModelChoice = {
  isAutoMode: true,
  isUnchosen: false,
  modelKey: '',
};

export const NO_MODEL_CHOICE: GenerationModelChoice = {
  ...AUTO_MODEL_CHOICE,
  isAutoMode: false,
};

type SavedMediaModels = Partial<
  Record<
    'defaultImageModel' | 'defaultImageToVideoModel' | 'defaultVideoModel',
    string | null
  >
>;

/**
 * Reads the shared generation-setup scope's model/priority/outputs prefs,
 * treating a field as "preferred" only when its source is `'user'` — mirrors
 * the null-vs-set distinction the retired `agent-preferred-model.store` made
 * between "never chosen" and "explicitly set to Auto".
 */
export function readAgentGenerationPreference(
  scope: string,
  defaults: GenerationSetupValues,
): AgentGenerationPreference {
  const setup = getGenerationSetup(scope, defaults);
  return {
    hasModelPreference: setup.sources.modelKey === 'user',
    model: setup.values.modelKey,
    outputs: setup.sources.outputs === 'user' ? setup.values.outputs : null,
    priority:
      setup.sources.prioritize === 'user' ? setup.values.prioritize : null,
  };
}

export function resolveGenerationModelStart(
  preference: AgentGenerationPreference,
  requestedModel: string | undefined,
): GenerationModelChoice {
  const modelKey = preference.hasModelPreference
    ? preference.model
    : (requestedModel ?? '');
  return {
    isAutoMode: modelKey === '',
    isUnchosen: !preference.hasModelPreference && modelKey === '',
    modelKey,
  };
}

/**
 * The saved default a card starts on when nobody chose a model: the brand's,
 * then the organization's. A default outside the offered models is skipped.
 */
export function findSavedGenerationModel({
  brand,
  generationType,
  hasStartFrame,
  models,
  organization,
}: {
  brand: SavedMediaModels | null | undefined;
  generationType: 'image' | 'video';
  hasStartFrame: boolean;
  models: readonly GenerationModel[];
  organization: SavedMediaModels | null | undefined;
}): string | undefined {
  const field =
    generationType === 'image'
      ? 'defaultImageModel'
      : hasStartFrame
        ? 'defaultImageToVideoModel'
        : 'defaultVideoModel';
  return [brand?.[field], organization?.[field]].find(
    (saved): saved is string =>
      Boolean(saved) && models.some((model) => model.key === saved),
  );
}
