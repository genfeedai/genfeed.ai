import type { RouterPriority } from '@genfeedai/contracts';
import type { GenerationSetupValues } from '@genfeedai/contracts/interfaces/studio/generation-setup.interface';
import { getGenerationSetup } from '@ui/dropdowns/generation-setup/generation-setup.store';

export interface AgentGenerationPreference {
  /** The result the user picked (Draft, HD…) in place of a model. */
  choiceId?: string;
  /** Whether the shared setup scope has an explicit (`'user'`) model pick. */
  hasModelPreference: boolean;
  model: string;
  outputs: number | null;
  priority: RouterPriority | null;
}

/** Where a generation card's model selector starts. */
export interface GenerationModelChoice {
  /**
   * The picked result. Its model is looked up at render time, so it follows
   * the catalog; when no model serves it, the rest of this choice applies.
   */
  choiceId?: string;
  isAutoMode: boolean;
  /** Neither the user nor the request named a model or Auto. */
  isUnchosen: boolean;
  modelKey: string;
}

const AUTO_MODEL_CHOICE: GenerationModelChoice = {
  isAutoMode: true,
  isUnchosen: false,
  modelKey: '',
};

export const NO_MODEL_CHOICE: GenerationModelChoice = {
  ...AUTO_MODEL_CHOICE,
  isAutoMode: false,
};

type SavedMediaModelField =
  | 'defaultImageEditModel'
  | 'defaultImageModel'
  | 'defaultImageToVideoModel'
  | 'defaultMusicModel'
  | 'defaultVideoModel'
  | 'defaultVoiceModel';

/** The saved default models a member, a brand or an organization can carry. */
export type SavedMediaModels = Partial<
  Record<SavedMediaModelField, string | null>
>;

export interface SavedGenerationModel {
  modelKey: string;
  source: 'brand' | 'organization' | 'personal';
}

const SAVED_MODEL_FIELDS = {
  image: 'defaultImageModel',
  'image-edit': 'defaultImageEditModel',
  music: 'defaultMusicModel',
  video: 'defaultVideoModel',
  voice: 'defaultVoiceModel',
} as const satisfies Record<string, SavedMediaModelField>;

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
    ...(setup.sources.modelChoice === 'user' && setup.values.modelChoice
      ? { choiceId: setup.values.modelChoice }
      : {}),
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
  if (preference.choiceId) {
    return {
      ...AUTO_MODEL_CHOICE,
      choiceId: preference.choiceId,
      isUnchosen: true,
    };
  }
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
 * The saved default that applies when nobody chose a model: the member's own,
 * then the brand's, then the organization's. A default outside the offered
 * models is skipped; leave `models` out while the offer is still unknown.
 */
export function findSavedGenerationModel({
  brand,
  generationType,
  hasStartFrame,
  models,
  organization,
  personal,
}: {
  brand: SavedMediaModels | null | undefined;
  generationType: keyof typeof SAVED_MODEL_FIELDS;
  hasStartFrame: boolean;
  models: readonly { key: string }[] | undefined;
  organization: SavedMediaModels | null | undefined;
  personal: SavedMediaModels | null | undefined;
}): SavedGenerationModel | undefined {
  const field =
    generationType === 'video' && hasStartFrame
      ? 'defaultImageToVideoModel'
      : SAVED_MODEL_FIELDS[generationType];
  const saved = { brand, organization, personal };
  for (const source of ['personal', 'brand', 'organization'] as const) {
    const modelKey = saved[source]?.[field];
    if (
      modelKey &&
      (!models || models.some((model) => model.key === modelKey))
    ) {
      return { modelKey, source };
    }
  }
  return undefined;
}
