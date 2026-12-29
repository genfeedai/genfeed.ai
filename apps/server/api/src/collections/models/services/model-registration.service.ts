import { nativeSoundNote } from '@api/collections/models/utils/native-sound.util';
import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ModelCategory, ModelLifecycle } from '@genfeedai/contracts';
import {
  canWriteText,
  isRetiredGenerationModel,
  KLING_45_OFFER,
} from '@genfeedai/contracts/constants';
import {
  CALLABLE_GENERATION_MODEL_TYPES,
  type CallableGenerationModel,
  type CallableGenerationModelType,
  type GenerationModelSample,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import {
  platformOrTenantScope,
  platformTenantProof,
} from '@libs/prisma/platform-scope';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { OrganizationSettingsService } from '../../organization-settings/services/organization-settings.service';
import type { TrainingDocument } from '../../trainings/schemas/training.schema';
import type { ModelDocument } from '../schemas/model.schema';
import {
  findUnpriceableModelIds,
  unpriceableModelsScope,
} from '../utils/model-pricing-attention.util';
import { findPublicSampleOutputs } from '../utils/model-public-detail.util';
import { ModelsService } from './models.service';

/** One large example and three to switch to. */
const MODEL_SAMPLES_LIMIT = 4;

function isCallableGenerationModelType(
  value: string,
): value is CallableGenerationModelType {
  return (CALLABLE_GENERATION_MODEL_TYPES as readonly string[]).includes(value);
}

type EnabledModelRow = {
  category: string;
  key: string;
  label: string;
  note?: string;
};

@Traced()
@Injectable()
export class ModelRegistrationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orgSettingsService: OrganizationSettingsService,
    private readonly logger: LoggerService,
    private readonly modelsService: ModelsService,
  ) {}

  /**
   * `isAllowlistSkipped` is for a model the platform chose, not the user: the
   * storyboard still model is a system setting, so it must not depend on each
   * organization's enabled-model list. Ownership, retirement and activity are
   * still checked.
   */
  async validateModelForOrg(
    modelKey: string,
    organizationId: string,
    options: { isAllowlistSkipped?: boolean } = {},
  ): Promise<ModelDocument> {
    const model = await this.findVisibleModel(modelKey, organizationId);

    if (isRetiredGenerationModel(modelKey))
      throw new RetiredModelException(modelKey, model?.label);
    if (!model) {
      throw new BadRequestException(`Unknown model: ${modelKey}`);
    }

    // Org ownership check
    if (model.organizationId && model.organizationId !== organizationId) {
      throw new ForbiddenException('Model not available for this organization');
    }

    // A retired model has no successor and is never swapped for another one:
    // the caller stops until the user picks a new model.
    if (model.lifecycle === ModelLifecycle.RETIRED) {
      throw new RetiredModelException(modelKey, model.label);
    }

    // Checked before the enabled set, which never holds an inactive model, so
    // the caller learns the model is switched off rather than not enabled.
    if (!model.isActive) {
      throw new ForbiddenException('Model is not available for execution');
    }

    if (!options.isAllowlistSkipped) {
      // The catalog and the organization's own models, minus what it turned
      // off, plus what it turned on outside the catalog.
      const enabledModelIds =
        await this.orgSettingsService.resolveEnabledModelIds(organizationId);

      if (enabledModelIds.length === 0) {
        throw new ForbiddenException('No models enabled for this workspace');
      }

      // Saved workflows retain the Replicate key and its native input contract.
      // Once associated, workspace visibility belongs to the logical row.
      const selection =
        model.isProviderVariant &&
        !model.organizationId &&
        model.key === KLING_45_OFFER.executionModelKey &&
        model.provider === KLING_45_OFFER.provider
          ? await this.modelsService.findOne({
              key: KLING_45_OFFER.modelKey,
              organizationId: null,
            })
          : model;
      if (!selection || !enabledModelIds.includes(selection.id)) {
        throw new ForbiddenException('Model not enabled for this organization');
      }
    }

    return model;
  }

  /**
   * Stops a retired catalog model by its key. A key the registry does not carry
   * passes: a provider destination or version id outside the catalog is not a
   * choice this service can judge. Every other gate stays with
   * {@link validateModelForOrg}.
   */
  async assertNotRetired(
    modelKey: string,
    organizationId: string,
  ): Promise<void> {
    const model = await this.findVisibleModel(modelKey, organizationId);
    if (
      isRetiredGenerationModel(modelKey) ||
      model?.lifecycle === ModelLifecycle.RETIRED
    ) {
      throw new RetiredModelException(modelKey, model?.label);
    }
  }

  /**
   * Catalog keys this account can pass to generate or transform_media.
   * Same gates as the organization model list: allowlist (id or key),
   * active, not retired, not unpriceable, platform rows plus this org.
   */
  async listCallableGenerationModels(
    organizationId: string,
    category?: CallableGenerationModelType,
  ): Promise<CallableGenerationModel[]> {
    if (category !== undefined && !isCallableGenerationModelType(category)) {
      return [];
    }
    const rows = await this.listEnabledModelRows(
      organizationId,
      category ? [category] : CALLABLE_GENERATION_MODEL_TYPES,
    );
    return rows.flatMap((row) =>
      isCallableGenerationModelType(row.category)
        ? [
            {
              key: row.key,
              label: row.label,
              ...(row.note ? { note: row.note } : {}),
              type: row.category,
            },
          ]
        : [],
    );
  }

  /**
   * Public outputs a platform model already made, so a choice of model can be
   * seen. They decorate an answer, so a failed read gives none.
   */
  async listPublicModelSamples(
    modelKey: string,
  ): Promise<GenerationModelSample[]> {
    try {
      // tenant-scope-ignore: platform catalog rows only (organizationId null)
      const model = await this.prisma.model.findFirst({
        select: {
          category: true,
          key: true,
          providerOffers: {
            select: {
              executionModel: { select: { endpoint: true, key: true } },
            },
          },
        },
        where: {
          AND: platformTenantProof(),
          isActive: true,
          isDeleted: false,
          isPublic: true,
          key: modelKey,
          organizationId: null,
        },
      });
      if (!model) return [];
      const keys = [
        model.key,
        ...model.providerOffers.flatMap(({ executionModel }) => [
          executionModel.key,
          executionModel.endpoint,
        ]),
      ].filter(Boolean);
      const outputs = await findPublicSampleOutputs(
        this.prisma,
        model.category,
        [...new Set(keys)],
        model.key,
        MODEL_SAMPLES_LIMIT,
      );
      return outputs.flatMap(({ category, cdnUrl, id, thumbnailUrl }) =>
        cdnUrl
          ? [
              {
                id,
                kind: category === 'VIDEO' ? 'video' : 'image',
                ...(thumbnailUrl ? { thumbnailUrl } : {}),
                url: cdnUrl,
              },
            ]
          : [],
      );
    } catch (error: unknown) {
      this.logger.warn('Could not read the samples of a model', {
        error,
        modelKey,
      });
      return [];
    }
  }

  /**
   * Text catalog keys under the same gates as listCallableGenerationModels.
   * Text is not a media generation type, so it is listed separately and never
   * appears in get_generation_options.
   */
  async listCallableTextModels(
    organizationId: string,
  ): Promise<Array<{ key: string; label: string }>> {
    const rows = await this.listEnabledModelRows(organizationId, [
      ModelCategory.TEXT,
    ]);
    return rows.map(({ key, label }) => ({ key, label }));
  }

  private async listEnabledModelRows(
    organizationId: string,
    categories: readonly string[],
  ): Promise<EnabledModelRow[]> {
    const enabledModelIds =
      await this.orgSettingsService.resolveEnabledModelIds(organizationId);
    if (enabledModelIds.length === 0) {
      return [];
    }

    const unpriceableIds = await findUnpriceableModelIds(
      this.prisma,
      unpriceableModelsScope(organizationId),
    );
    // tenant-scope-ignore: platform catalog plus this organization via platformOrTenantScope, with isDeleted:false; other tenants never match
    const rows = await this.prisma.model.findMany({
      orderBy: [{ category: 'asc' }, { label: 'asc' }],
      select: {
        capabilities: true,
        category: true,
        hasAudioToggle: true,
        hasSpeech: true,
        id: true,
        key: true,
        label: true,
        provider: true,
      },
      where: {
        ...platformOrTenantScope(organizationId),
        AND: [
          { id: { in: enabledModelIds } },
          ...(unpriceableIds.length > 0
            ? [{ id: { notIn: unpriceableIds } }]
            : []),
        ],
        category: { in: [...categories] },
        isActive: true,
        isDeleted: false,
        isProviderVariant: false,
        lifecycle: { not: ModelLifecycle.RETIRED },
      },
    });

    const models: EnabledModelRow[] = [];
    for (const row of rows) {
      const key = row.key.trim();
      // Image readers share the text category and cannot write.
      if (!key || (row.category === ModelCategory.TEXT && !canWriteText(row))) {
        continue;
      }
      models.push({
        category: row.category,
        key,
        label: row.label.trim() || key,
        note:
          row.category === ModelCategory.VIDEO
            ? nativeSoundNote(key, row)
            : undefined,
      });
    }
    return models;
  }

  private async findVisibleModel(
    key: string,
    organizationId: string,
  ): Promise<ModelDocument | null> {
    const privateModel = await this.modelsService.findOne({
      key,
      organizationId,
    });
    if (privateModel) {
      return privateModel;
    }
    return this.modelsService.findOne({ key, organizationId: null });
  }

  async createFromTraining(training: TrainingDocument): Promise<ModelDocument> {
    try {
      // An organization's own model is in its base set: no settings write.
      const newModel = await this.modelsService.createFromTraining(training);
      this.logger.log(
        `Created model ${newModel.key} from training ${training.id}`,
      );
      return newModel;
    } catch (err: unknown) {
      const error = err as { code?: string };
      if (error.code === 'P2002') {
        const raceWinner = await this.modelsService.findOne({
          trainingId: training.id,
        });
        if (raceWinner) {
          return raceWinner;
        }
      }
      throw err;
    }
  }

  async reconcileTrainingModels(): Promise<void> {
    const allTrainings = await this.prisma.training.findMany({
      where: { isDeleted: false, stage: 'READY' },
    });

    const orphanedTrainings: typeof allTrainings = [];

    for (const training of allTrainings) {
      const model = await this.prisma.model.findFirst({
        where: { trainingId: training.id },
        select: { id: true },
      });
      if (!model) {
        orphanedTrainings.push(training);
      }
    }

    for (const training of orphanedTrainings) {
      try {
        await this.createFromTraining(training as unknown as TrainingDocument);
      } catch (err: unknown) {
        const error = err as { message?: string };
        this.logger.error(
          `Reconciliation failed for training ${training.id}: ${error.message}`,
        );
      }
    }

    this.logger.log(
      `Reconciled ${orphanedTrainings.length} orphaned trainings`,
    );
  }
}
