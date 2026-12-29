import { ModelsService } from '@api/collections/models/services/models.service';
import { ModelCategory } from '@genfeedai/contracts';
import {
  canWriteText,
  DEFAULT_MODEL_CHOICE_TYPES,
  type GenerationChoiceType,
  isVoiceSpeechModel,
  readSavedChoice,
} from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

/** Saved default-model fields of organizations, brands and members, by what they run. */
const DEFAULT_MODEL_FIELD_CATEGORIES = {
  defaultCopywritingModel: ModelCategory.TEXT,
  defaultImageEditModel: ModelCategory.IMAGE_EDIT,
  defaultImageModel: ModelCategory.IMAGE,
  defaultImageToVideoModel: ModelCategory.VIDEO,
  defaultModel: ModelCategory.TEXT,
  defaultModelReview: ModelCategory.TEXT,
  defaultModelUpdate: ModelCategory.TEXT,
  defaultMusicModel: ModelCategory.MUSIC,
  defaultRewritingModel: ModelCategory.TEXT,
  defaultVideoModel: ModelCategory.VIDEO,
  defaultVoiceModel: ModelCategory.VOICE,
} as const satisfies Record<string, ModelCategory>;

type DefaultModelField = keyof typeof DEFAULT_MODEL_FIELD_CATEGORIES;
type DefaultModelFields = Partial<Record<DefaultModelField, unknown>>;

const DEFAULT_MODEL_FIELDS = Object.keys(
  DEFAULT_MODEL_FIELD_CATEGORIES,
) as DefaultModelField[];

const CHOICE_TYPES: Partial<Record<DefaultModelField, GenerationChoiceType>> =
  DEFAULT_MODEL_CHOICE_TYPES;

/** Whether a value names a result the field can hold, such as HD for images. */
function isFieldChoice(field: DefaultModelField, value: unknown): boolean {
  const type = CHOICE_TYPES[field];
  return (
    type !== undefined &&
    typeof value === 'string' &&
    readSavedChoice(type, value) !== undefined
  );
}

/**
 * Refuses a saved default that no generation could run: a key that names no
 * available model, or a model or result of another type.
 */
@Traced()
@Injectable()
export class DefaultModelFieldsService {
  constructor(private readonly modelsService: ModelsService) {}

  /**
   * Refuses a newly picked model that reads images, for settings that also
   * accept keys outside the catalog.
   */
  async assertCanWriteText(params: {
    keys: ReadonlyArray<string | undefined>;
    organizationId: string;
    stored: ReadonlyArray<string | undefined>;
  }): Promise<void> {
    const keys = params.keys.filter(
      (key) => Boolean(key) && !params.stored.includes(key),
    );
    if (keys.length === 0) {
      return;
    }

    const models = await this.modelsService.findAvailableModels({
      category: ModelCategory.TEXT,
      organizationId: params.organizationId,
    });
    const rejected = models.find(
      (model) => keys.includes(model.key) && !canWriteText(model),
    );
    if (rejected) {
      throw new BadRequestException(
        `"${rejected.key}" is not an available ${ModelCategory.TEXT} model`,
      );
    }
  }

  /**
   * Checks only new values. An empty value clears the default, and a settings
   * form resends every field, so a stored default whose model has since been
   * retired must not block an unrelated save.
   */
  async validate(params: {
    changes: DefaultModelFields;
    /** Omitted: platform models and those of the signed-in organization. */
    organizationId?: string;
    stored: DefaultModelFields | null;
  }): Promise<void> {
    const fields = DEFAULT_MODEL_FIELDS.filter(
      (field) =>
        Boolean(params.changes[field]) &&
        params.changes[field] !== params.stored?.[field] &&
        !isFieldChoice(field, params.changes[field]),
    );
    if (fields.length === 0) {
      return;
    }

    const models = await this.modelsService.findAvailableModels({
      organizationId: params.organizationId,
    });

    for (const field of fields) {
      const key = params.changes[field];
      const category = DEFAULT_MODEL_FIELD_CATEGORIES[field];
      if (
        !models.some(
          (model) =>
            model.key === key &&
            model.category === category &&
            // Image readers share the text category and cannot write.
            (category !== ModelCategory.TEXT || canWriteText(model)) &&
            // Avatar rows share the voice category and cannot speak a text.
            (category !== ModelCategory.VOICE || isVoiceSpeechModel(model.key)),
        )
      ) {
        throw new BadRequestException(
          `${field} "${String(key)}" is not an available ${category} model`,
        );
      }
    }
  }
}
