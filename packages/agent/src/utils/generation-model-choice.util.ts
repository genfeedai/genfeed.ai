import type { RouterPriority } from '@genfeedai/contracts';
import {
  DEFAULT_MODEL_CHOICE_TYPES,
  type GenerationChoiceModel,
  isSavedChoice,
  type ModelChoiceSelection,
  readSavedChoice,
  resolveGenerationChoice,
} from '@genfeedai/contracts/constants/generation-choices.constant';
import type { GenerationSetupValues } from '@genfeedai/contracts/interfaces/studio/generation-setup.interface';
import { getGenerationSetup } from '@ui/dropdowns/generation-setup/generation-setup.store';

export interface AgentGenerationPreference {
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
  /** Set when the default is a result (Draft, HD) rather than a model. */
  choiceId?: string;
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
 * Reads the shared generation-setup scope's priority/outputs prefs, treating a
 * field as "preferred" only when its source is `'user'`.
 */
export function readAgentGenerationPreference(
  scope: string,
  defaults: GenerationSetupValues,
): AgentGenerationPreference {
  const setup = getGenerationSetup(scope, defaults);
  return {
    outputs: setup.sources.outputs === 'user' ? setup.values.outputs : null,
    priority:
      setup.sources.prioritize === 'user' ? setup.values.prioritize : null,
  };
}

/**
 * What the conversation makes this with comes first, then an Auto picked on
 * this card, then the model the request named.
 */
export function resolveGenerationModelStart({
  conversationChoice,
  hasPickedAuto = false,
  requestedModel,
}: {
  conversationChoice: ModelChoiceSelection | undefined;
  hasPickedAuto?: boolean;
  requestedModel: string | undefined;
}): GenerationModelChoice {
  if (conversationChoice?.choiceId) {
    return {
      ...AUTO_MODEL_CHOICE,
      choiceId: conversationChoice.choiceId,
      isUnchosen: true,
    };
  }
  if (conversationChoice?.modelKey) {
    return { ...NO_MODEL_CHOICE, modelKey: conversationChoice.modelKey };
  }
  if (hasPickedAuto) {
    return AUTO_MODEL_CHOICE;
  }
  const modelKey = requestedModel ?? '';
  return {
    isAutoMode: modelKey === '',
    isUnchosen: modelKey === '',
    modelKey,
  };
}

/** What a saved value runs on among the offered models, if anything. */
function resolveSavedModel(
  field: SavedMediaModelField,
  savedValue: string,
  models: readonly GenerationChoiceModel[],
  hasImageInput: boolean,
): Omit<SavedGenerationModel, 'source'> | undefined {
  if (!isSavedChoice(savedValue)) {
    return models.some((model) => model.key === savedValue)
      ? { modelKey: savedValue }
      : undefined;
  }
  if (field === 'defaultImageEditModel' || field === 'defaultMusicModel') {
    return undefined;
  }
  const type = DEFAULT_MODEL_CHOICE_TYPES[field];
  const choiceId = readSavedChoice(type, savedValue);
  const modelKey = resolveGenerationChoice(type, choiceId, models, {
    hasImageInput,
  })?.key;
  return modelKey ? { choiceId, modelKey } : undefined;
}

/**
 * The saved default that applies when nobody chose a model: the member's own,
 * then the brand's, then the organization's. A saved result (Draft, HD) is the
 * model Genfeed recommends for it today. A default outside the offered models
 * is skipped; leave `models` out while the offer is still unknown: an exact
 * model is then taken at its word, and a result names no model yet.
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
  models: readonly GenerationChoiceModel[] | undefined;
  organization: SavedMediaModels | null | undefined;
  personal: SavedMediaModels | null | undefined;
}): SavedGenerationModel | undefined {
  const field =
    generationType === 'video' && hasStartFrame
      ? 'defaultImageToVideoModel'
      : SAVED_MODEL_FIELDS[generationType];
  const saved = { brand, organization, personal };
  for (const source of ['personal', 'brand', 'organization'] as const) {
    const savedValue = saved[source]?.[field];
    if (!savedValue) {
      continue;
    }
    if (!models) {
      return isSavedChoice(savedValue)
        ? undefined
        : { modelKey: savedValue, source };
    }
    const model = resolveSavedModel(field, savedValue, models, hasStartFrame);
    if (model) {
      return { ...model, source };
    }
  }
  return undefined;
}
