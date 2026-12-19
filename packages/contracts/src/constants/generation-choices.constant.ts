import { ModelLifecycle, QualityTier } from '..';
import type { IModel } from '../interfaces/content/model.interface';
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
} as const;

export type GenerationChoiceType = keyof typeof GENERATION_CHOICE_IDS;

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

export function isGenerationChoiceType(
  value: unknown,
): value is GenerationChoiceType {
  return value === 'image' || value === 'video';
}

export function isGenerationChoiceId(
  type: GenerationChoiceType,
  value: unknown,
): value is GenerationChoiceId {
  return GENERATION_CHOICE_IDS[type].some((id) => id === value);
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
  type: GenerationChoiceType,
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
  type: GenerationChoiceType,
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
  pick('draft', draft);
  pick(
    'hd',
    candidates.find(
      (model) =>
        model.qualityTier === QualityTier.HIGH && model.key !== draft?.key,
    ),
  );

  // Two choices on one model would be the same choice twice. The subject with
  // the fewest models picks first, so a model good at several is left to it.
  const subjects = GENERATION_CHOICE_IDS[type]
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

  return GENERATION_CHOICE_IDS[type].flatMap((id) => {
    const model = picks.get(id);
    return model ? [{ id, model }] : [];
  });
}

/** The model one choice runs today, or undefined when nothing can serve it. */
export function resolveGenerationChoice<TModel extends GenerationChoiceModel>(
  type: GenerationChoiceType,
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
