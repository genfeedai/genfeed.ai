import { ModelLifecycle, QualityTier } from '..';
import type { IModel } from '../interfaces/content/model.interface';
import {
  AGENT_CHAT_CAPABILITY,
  LLM_DEFAULTS,
} from './agent-chat-models.constant';
import {
  getModelMaxReferences,
  isReferencesMandatory,
  requiresFirstFrame,
} from './model-helpers.constant';
import type { ModelStrength } from './model-strengths.constant';

/**
 * What a person can ask for, by the kind of thing being made. People choose a
 * result; the model behind it is whichever recommended one fits best today.
 */
export const GENERATION_CHOICE_IDS = {
  image: ['draft', 'hd', 'product', 'portrait'],
  video: ['draft', 'hd', 'cinematic'],
  // Videos of a person talking (UGC). Their models take a person and a voice,
  // so a Video choice can never run one.
  avatar: ['draft', 'hd'],
  article: ['draft', 'finished'],
  post: ['draft', 'finished'],
  conversation: ['quick', 'deep'],
  voice: ['draft', 'hd'],
} as const;

export type GenerationChoiceType = keyof typeof GENERATION_CHOICE_IDS;

export const GENERATION_CHOICE_TYPES = Object.keys(
  GENERATION_CHOICE_IDS,
) as GenerationChoiceType[];

/**
 * Types whose choices come from writing roles instead of the registry. Text is
 * priced per token, so registry cost and quality say little about prose; the
 * role says which model writes best today and moves every choice with it.
 */
export type WritingChoiceType = 'article' | 'post';

/** Types whose choices are picked from the recommended registry models. */
export type ModelChoiceType = Exclude<GenerationChoiceType, WritingChoiceType>;

export const WRITING_CHOICE_MODEL_KEYS = {
  draft: LLM_DEFAULTS.productTextFallback,
  finished: LLM_DEFAULTS.contentWriting,
} as const;

export type GenerationChoiceId =
  (typeof GENERATION_CHOICE_IDS)[GenerationChoiceType][number];

/** The registry facts a choice is resolved from. */
export type GenerationChoiceModel = Pick<
  IModel,
  | 'cost'
  | 'createdAt'
  | 'isActive'
  | 'isDefault'
  | 'isDiscovered'
  | 'isFree'
  | 'isHighlighted'
  | 'isReferencesMandatory'
  | 'key'
  | 'lifecycle'
  | 'qualityTier'
  | 'recommendedFor'
  | 'reviewStatus'
  | 'trainingId'
>;

export interface GenerationChoiceInputs {
  /** A start frame (video) or a reference picture (image) is attached. */
  hasImageInput: boolean;
}

export interface ResolvedGenerationChoice<
  TModel extends GenerationChoiceModel = GenerationChoiceModel,
> {
  id: GenerationChoiceId;
  model: TModel;
}

/**
 * What a person picked: a result, one exact model, or Auto when both are empty.
 * Never both, because an exact model does not follow the choice's updates.
 */
export interface ModelChoiceSelection {
  choiceId: string;
  modelKey: string;
}

/** The picks kept on one conversation. A type left out is on Auto. */
export type ModelChoices = Partial<
  Record<GenerationChoiceType, ModelChoiceSelection>
>;

const MODEL_KEY_MAX_LENGTH = 200;

const CHOICE_STRENGTHS: Partial<Record<GenerationChoiceId, ModelStrength>> = {
  cinematic: 'cinematic',
  portrait: 'portrait',
  product: 'product',
};

const QUALITY_RANK: Record<string, number> = {
  [QualityTier.BASIC]: 0,
  [QualityTier.STANDARD]: 1,
  [QualityTier.HIGH]: 2,
  [QualityTier.ULTRA]: 3,
};

/**
 * The quality the better choice asks for. Where the top tier costs far more
 * (pictures and footage) it stays an exact pick; where it does not, it counts.
 */
const BEST_TIERS: Record<ModelChoiceType, readonly QualityTier[]> = {
  avatar: [QualityTier.HIGH],
  conversation: [QualityTier.HIGH, QualityTier.ULTRA],
  image: [QualityTier.HIGH],
  video: [QualityTier.HIGH],
  voice: [QualityTier.HIGH, QualityTier.ULTRA],
};

export function isGenerationChoiceType(
  value: unknown,
): value is GenerationChoiceType {
  return GENERATION_CHOICE_TYPES.some((type) => type === value);
}

export function isWritingChoiceType(
  value: unknown,
): value is WritingChoiceType {
  return value === 'article' || value === 'post';
}

export function isModelChoiceType(value: unknown): value is ModelChoiceType {
  return isGenerationChoiceType(value) && !isWritingChoiceType(value);
}

export function isGenerationChoiceId(
  type: GenerationChoiceType,
  value: unknown,
): value is GenerationChoiceId {
  return GENERATION_CHOICE_IDS[type].some((id) => id === value);
}

/** One pick that means something for its type: a choice or a key, never both. */
export function isModelChoiceSelection(
  type: GenerationChoiceType,
  value: unknown,
): value is ModelChoiceSelection {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { choiceId, modelKey } = value as Partial<
    Record<keyof ModelChoiceSelection, unknown>
  >;
  if (choiceId === '') {
    return (
      typeof modelKey === 'string' &&
      modelKey.trim().length > 0 &&
      modelKey.length <= MODEL_KEY_MAX_LENGTH
    );
  }
  return modelKey === '' && isGenerationChoiceId(type, choiceId);
}

/** A whole set of picks, refused when any part of it means nothing. */
export function isModelChoices(value: unknown): value is ModelChoices {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.entries(value).every(
      ([type, selection]) =>
        isGenerationChoiceType(type) && isModelChoiceSelection(type, selection),
    )
  );
}

/** Stored picks, without the entries that no longer mean anything. */
export function readModelChoices(value: unknown): ModelChoices {
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  const stored = value as Record<string, unknown>;
  const choices: ModelChoices = {};
  for (const type of GENERATION_CHOICE_TYPES) {
    const selection = stored[type];
    if (isModelChoiceSelection(type, selection)) {
      choices[type] = {
        choiceId: selection.choiceId,
        modelKey: selection.modelKey,
      };
    }
  }
  return choices;
}

/**
 * The saved default-model fields that can hold a result, and what each makes.
 * Image edits and music have no results to pick from; they keep exact models.
 */
export const DEFAULT_MODEL_CHOICE_TYPES = {
  defaultCopywritingModel: 'post',
  defaultImageModel: 'image',
  defaultImageToVideoModel: 'video',
  defaultRewritingModel: 'post',
  defaultVideoModel: 'video',
  defaultVoiceModel: 'voice',
} as const satisfies Record<string, GenerationChoiceType>;

const SAVED_CHOICE_PREFIX = 'choice:';

/**
 * A result written where an exact model key is otherwise saved, so one saved
 * value is either the result, which follows Genfeed's updates, or one model.
 */
export function toSavedChoice(choiceId: GenerationChoiceId): string {
  return `${SAVED_CHOICE_PREFIX}${choiceId}`;
}

/** Whether a saved value names a result, known or not, rather than a model. */
export function isSavedChoice(value: string | null | undefined): boolean {
  return value?.startsWith(SAVED_CHOICE_PREFIX) ?? false;
}

/** The result a saved value names for this type, or undefined for a model key. */
export function readSavedChoice(
  type: GenerationChoiceType,
  value: string | null | undefined,
): GenerationChoiceId | undefined {
  if (!value || !isSavedChoice(value)) {
    return undefined;
  }
  const choiceId = value.slice(SAVED_CHOICE_PREFIX.length);
  return isGenerationChoiceId(type, choiceId) ? choiceId : undefined;
}

/** The model a writing choice runs today. */
export function resolveWritingChoiceModelKey(
  choiceId: string,
): string | undefined {
  return choiceId === 'draft' || choiceId === 'finished'
    ? WRITING_CHOICE_MODEL_KEYS[choiceId]
    : undefined;
}

/**
 * Day a model entered the registry. Rows of one release are written minutes
 * apart, so the day is compared: within it, the other facts decide.
 */
function getReleaseDay(model: GenerationChoiceModel): number {
  const createdAt = Date.parse(model.createdAt);
  return Number.isNaN(createdAt) ? 0 : Math.floor(createdAt / 86_400_000);
}

function compareNewest(
  a: GenerationChoiceModel,
  b: GenerationChoiceModel,
): number {
  return (
    getReleaseDay(b) - getReleaseDay(a) ||
    Number(b.isDefault) - Number(a.isDefault) ||
    Number(b.isHighlighted ?? false) - Number(a.isHighlighted ?? false) ||
    (QUALITY_RANK[b.qualityTier ?? ''] ?? 0) -
      (QUALITY_RANK[a.qualityTier ?? ''] ?? 0) ||
    a.cost - b.cost ||
    a.key.localeCompare(b.key)
  );
}

function canRunChoice(
  type: ModelChoiceType,
  model: GenerationChoiceModel,
  { hasImageInput }: GenerationChoiceInputs,
): boolean {
  if (
    !model.isActive ||
    model.lifecycle !== ModelLifecycle.RECOMMENDED ||
    model.trainingId ||
    model.isFree === true ||
    model.cost <= 0 ||
    (model.isDiscovered && model.reviewStatus !== 'approved')
  ) {
    return false;
  }

  if (type === 'conversation') {
    // The text category also holds models that cannot run the agent's tools.
    return model.recommendedFor?.includes(AGENT_CHAT_CAPABILITY) ?? false;
  }

  if (type !== 'image' && type !== 'video') {
    return true;
  }

  if (hasImageInput) {
    return getModelMaxReferences(model.key) > 0;
  }

  return type === 'video'
    ? !requiresFirstFrame(model.key)
    : !(model.isReferencesMandatory || isReferencesMandatory(model.key));
}

/**
 * The choices on offer for a type, each with the model it runs today.
 *
 * Only recommended models take part, so recommending a newer one moves the
 * choice to it and nothing else has to change. A choice no recommended model
 * can serve is left out rather than filled with a weaker match. The caller
 * passes the models the workspace may use.
 */
export function resolveGenerationChoices<TModel extends GenerationChoiceModel>(
  type: ModelChoiceType,
  models: readonly TModel[],
  inputs: GenerationChoiceInputs,
): ResolvedGenerationChoice<TModel>[] {
  const candidates = models
    .filter((model) => canRunChoice(type, model, inputs))
    .sort(compareNewest);
  const picks = new Map<GenerationChoiceId, TModel>();
  const pick = (id: GenerationChoiceId, model: TModel | undefined) => {
    if (model) {
      picks.set(id, model);
    }
  };

  // `sort` is stable, so the newest of the cheapest comes first.
  const draft = [...candidates].sort((a, b) => a.cost - b.cost)[0];
  const best = candidates.find(
    (model) =>
      BEST_TIERS[type].some((tier) => tier === model.qualityTier) &&
      model.key !== draft?.key,
  );
  const [draftId, bestId] = GENERATION_CHOICE_IDS[type];
  pick(draftId, draft);
  pick(bestId, best);

  // Two choices on one model would be the same choice twice. The subject with
  // the fewest models picks first, so a model good at several is left to it.
  const ids: readonly GenerationChoiceId[] = GENERATION_CHOICE_IDS[type];
  const subjects = ids
    .flatMap((id) => {
      const strength = CHOICE_STRENGTHS[id];
      return strength
        ? [
            {
              id,
              matches: candidates.filter((model) =>
                model.recommendedFor?.includes(strength),
              ),
            },
          ]
        : [];
    })
    .sort((a, b) => a.matches.length - b.matches.length);
  for (const { id, matches } of subjects) {
    const taken = new Set([...picks.values()].map((model) => model.key));
    pick(id, matches.find((model) => !taken.has(model.key)) ?? matches[0]);
  }

  return ids.flatMap((id) => {
    const model = picks.get(id);
    return model ? [{ id, model }] : [];
  });
}

/** The model one choice runs today, or undefined when nothing can serve it. */
export function resolveGenerationChoice<TModel extends GenerationChoiceModel>(
  type: ModelChoiceType,
  choiceId: string | undefined,
  models: readonly TModel[],
  inputs: GenerationChoiceInputs,
): TModel | undefined {
  if (!choiceId) {
    return undefined;
  }
  return resolveGenerationChoices(type, models, inputs).find(
    (choice) => choice.id === choiceId,
  )?.model;
}
