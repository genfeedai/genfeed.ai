import type { IModel } from '@genfeedai/contracts/interfaces';
import type { CharacterMentionModelLimit } from '@genfeedai/helpers/content/character-mention.util';
import { MAX_GENERATION_REFERENCES } from '@genfeedai/helpers/content/character-picture-allocation.util';
import { getModelCapability } from '@genfeedai/helpers/model-capability.helper';

/**
 * How many reference images the chosen model takes, so a character's extra
 * pictures are cut before submit and the user is told. Undefined while Auto
 * still has to choose the model.
 */
export function resolveCharacterModelLimit(
  modelKey: string,
  models: readonly IModel[],
): CharacterMentionModelLimit | undefined {
  const model = models.find((candidate) => candidate.key === modelKey);
  const capability = model ? getModelCapability(model) : null;
  if (!model || !capability || !('maxReferences' in capability)) {
    return undefined;
  }
  return {
    label: model.label,
    maxReferences:
      model.provider === 'crun'
        ? capability.maxReferences
        : Math.min(capability.maxReferences, MAX_GENERATION_REFERENCES),
  };
}
