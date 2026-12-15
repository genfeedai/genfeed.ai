import { ModelCategory } from '@genfeedai/contracts';
import { isVoiceSpeechModel } from '@genfeedai/contracts/constants';
import type { IModel } from '@genfeedai/contracts/interfaces';

/** The default-model settings, one row per task, shared by every scope that saves them. */
export const WRITING_MODEL_ROWS = [
  {
    descriptionKey: 'copywritingDescription',
    field: 'defaultCopywritingModel',
    labelKey: 'copywriting',
  },
  {
    descriptionKey: 'rewritingDescription',
    field: 'defaultRewritingModel',
    labelKey: 'rewriting',
  },
] as const;

export const MEDIA_MODEL_CATEGORIES = [
  ModelCategory.IMAGE,
  ModelCategory.IMAGE_EDIT,
  ModelCategory.VIDEO,
  ModelCategory.VOICE,
  ModelCategory.MUSIC,
] as const;

export const MEDIA_MODEL_ROWS = [
  {
    category: ModelCategory.IMAGE,
    field: 'defaultImageModel',
    labelKey: 'image',
  },
  {
    category: ModelCategory.IMAGE_EDIT,
    field: 'defaultImageEditModel',
    labelKey: 'imageEdit',
  },
  {
    category: ModelCategory.VIDEO,
    field: 'defaultVideoModel',
    labelKey: 'video',
  },
  {
    category: ModelCategory.VIDEO,
    field: 'defaultImageToVideoModel',
    labelKey: 'imageToVideo',
  },
  {
    category: ModelCategory.VOICE,
    field: 'defaultVoiceModel',
    labelKey: 'voice',
  },
  {
    category: ModelCategory.MUSIC,
    field: 'defaultMusicModel',
    labelKey: 'music',
  },
] as const;

/** The catalog models a row offers: avatar models share the voice category but cannot speak a script. */
export function modelsForDefaultRow(
  models: readonly IModel[],
  category: ModelCategory,
): IModel[] {
  return models.filter(
    (model) =>
      model.category === category &&
      (category !== ModelCategory.VOICE || isVoiceSpeechModel(model.key)),
  );
}
