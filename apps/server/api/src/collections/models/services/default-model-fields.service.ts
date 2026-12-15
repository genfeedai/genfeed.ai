import { ModelsService } from '@api/collections/models/services/models.service';
import { ModelCategory } from '@genfeedai/contracts';
import { isVoiceSpeechModel } from '@genfeedai/contracts/constants';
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

/**
 * Refuses a saved default that no generation could run: a key that names no
 * available model, or a model of another type.
 */
@Traced()
@Injectable()
export class DefaultModelFieldsService {
  constructor(private readonly modelsService: ModelsService) {}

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
        params.changes[field] !== params.stored?.[field],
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
