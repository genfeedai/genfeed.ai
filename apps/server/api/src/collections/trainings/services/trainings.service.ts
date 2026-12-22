import { randomUUID } from 'node:crypto';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import type { CreateTrainingDto } from '@api/collections/trainings/dto/create-training.dto';
import type { UpdateTrainingDto } from '@api/collections/trainings/dto/update-training.dto';
import type { TrainingDocument } from '@api/collections/trainings/schemas/training.schema';
import { zipTrainingImages } from '@api/collections/trainings/utils/training-archive.util';
import { MemoryMonitorService } from '@api/helpers/memory/monitor/memory-monitor.service';
import { scopedWhere } from '@api/index';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { requireStoredMediaKey } from '@api/services/media-urls/media-delivery-policy.util';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import {
  requireRelationId,
  resolveEntityId,
} from '@api/shared/utils/relation-id/relation-id.util';
import {
  FileInputType,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import {
  downloadBounded,
  publisherMediaDestination,
} from '@libs/security/bounded-download';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  HttpException,
  HttpStatus,
  Injectable,
  Optional,
} from '@nestjs/common';

const TRAINING_SOURCE_MAX_BYTES = 50 * 1024 * 1024;
const TRAINING_SOURCE_TIMEOUT_MS = 30_000;
const TRAINING_SOURCE_URL_TTL_SECONDS = 300;

export interface TrainingSourceImage {
  id: string;
  metadata: {
    extension?: string;
  };
}

interface TrainingOwnerMetadata {
  brandId?: string | null;
  organizationId?: string;
  userId?: string;
}

@Traced()
@Injectable()
export class TrainingsService extends BaseService<
  TrainingDocument,
  CreateTrainingDto,
  UpdateTrainingDto
> {
  private readonly constructorName = this.constructor.name;

  constructor(
    private readonly platformSettingsService: PlatformSettingsService,
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
    private readonly configService: ConfigService,
    private readonly filesClientService: FilesClientService,
    private readonly ingredientsService: IngredientsService,
    private readonly modelsService: ModelsService,
    private readonly replicateService: ReplicateService,
    private readonly websocketService: NotificationsPublisherService,
    private readonly memoryMonitorService: MemoryMonitorService,
    @Optional()
    private readonly authorizedMediaUrls?: AuthorizedMediaUrlService,
  ) {
    super(prisma, 'training', logger);
  }

  override create(
    createInput: CreateTrainingDto | Record<string, unknown>,
  ): Promise<TrainingDocument> {
    const input = createInput as CreateTrainingDto & Record<string, unknown>;
    const config =
      input.config &&
      typeof input.config === 'object' &&
      !Array.isArray(input.config)
        ? { ...(input.config as Record<string, unknown>) }
        : {};
    const configFields = [
      'baseModel',
      'category',
      'learningRate',
      'loraName',
      'loraRank',
      'model',
      'personaSlug',
      'progress',
      'provider',
      'seed',
      'status',
      'steps',
      'trigger',
    ] as const;

    for (const field of configFields) {
      if (input[field] !== undefined) {
        config[field] = input[field];
      }
    }

    const sourceIds = Array.isArray(input.sources)
      ? input.sources.filter(
          (sourceId): sourceId is string => typeof sourceId === 'string',
        )
      : [];

    return super.create({
      brandId: input.brandId,
      config,
      description: input.description,
      externalId: input.externalId,
      isDeleted: input.isDeleted,
      label: input.label,
      organizationId: input.organizationId,
      personaId: input.personaId,
      ...(sourceIds.length > 0
        ? { sources: { connect: sourceIds.map((id) => ({ id })) } }
        : input.sources && !Array.isArray(input.sources)
          ? { sources: input.sources }
          : {}),
      stage: input.stage,
      userId: input.userId,
    } as unknown as CreateTrainingDto);
  }

  /**
   * Resolve+validate source images, create the training record, and bind the
   * source images to it via a single bounded bulk update.
   *
   * Extracted from `TrainingsController.create` (#2049 follow-up) to keep the
   * controller thin and the file under the runtime-complexity line budget.
   */
  async createTrainingWithSources(
    createDto: CreateTrainingDto,
    identity: TrainingOwnerMetadata,
  ): Promise<{
    sourceImages: TrainingSourceImage[];
    training: TrainingDocument;
  }> {
    const ownerIds = {
      brandId: resolveEntityId(identity.brandId) ?? null,
      organizationId: requireRelationId(
        identity.organizationId,
        'organizationId',
        'Training owner',
      ),
      userId: requireRelationId(identity.userId, 'userId', 'Training owner'),
    };
    const sources = createDto.sources || [];

    if (sources.length < 10) {
      throw new HttpException(
        {
          detail: 'At least 10 sources are required for training',
          title: 'Validation failed',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const sourceResult = await this.ingredientsService.findAll(
      {
        where: {
          // Keep the source restriction and ownership restriction under
          // separate `AND` branches so neither predicate overwrites the other.
          AND: [
            { id: { in: sources } },
            {
              OR: [
                { userId: ownerIds.userId },
                { organizationId: ownerIds.organizationId },
              ],
            },
          ],
          category: IngredientCategory.IMAGE,
        },
      },
      {
        pagination: false,
      },
    );

    const sourceImages = (
      (sourceResult.docs as TrainingSourceImage[]) ?? []
    ).map((image) => ({
      id: image.id,
      metadata: image.metadata ?? {},
    }));

    if (sourceImages.length < 10) {
      throw new HttpException(
        {
          detail: 'Could not find all specified sources',
          title: 'Validation failed',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    let resolvedModel: string | undefined = createDto.model;
    if (!resolvedModel) {
      try {
        const defaultTrainer = await this.modelsService.findOne({
          isDefault: true,
          key: { contains: `^${MODEL_KEYS.REPLICATE_FAST_FLUX_TRAINER}` },
          provider: 'replicate',
        });
        resolvedModel = defaultTrainer?.key;
      } catch (error: unknown) {
        this.logger.error('Failed to find default trainer model', error);
      }
    }

    const training = await this.create({
      brandId: ownerIds.brandId,
      config: {
        category: createDto.category || 'subject',
        model:
          resolvedModel ||
          (await this.platformSettingsService.getFeatureSettings())
            .replicateTrainerModel,
        provider: createDto.provider || 'replicate',
        seed: createDto.seed ? Number(createDto.seed) : -1,
        status: IngredientStatus.PROCESSING,
        steps: createDto.steps ? Number(createDto.steps) : 1000,
        trigger: createDto.trigger || 'TOK',
      },
      description: createDto.description || '',
      label: createDto.label || 'Custom Model',
      organizationId: ownerIds.organizationId,
      sources: {
        connect: sourceImages.map((img) => ({ id: img.id })),
      },
      userId: ownerIds.userId,
    } as unknown as Parameters<TrainingsService['create']>[0]);

    if (!training) {
      throw new HttpException(
        {
          detail: 'Failed to create training',
          title: 'Failed to create training',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    // Every source image receives the identical payload, so this collapses to
    // a single tenant-scoped `updateMany` instead of N concurrent UPDATEs.
    // `trainingId` is the scalar FK — the legacy `training` relation alias is
    // not remapped by `normalizeData` and would reach Prisma unresolved.
    await this.ingredientsService.patchAll(
      {
        id: { in: sourceImages.map((img) => img.id) },
        OR: [
          { userId: ownerIds.userId },
          { organizationId: ownerIds.organizationId },
        ],
      },
      {
        category: IngredientCategory.SOURCE,
        trainingId: training.id as string,
      },
    );

    return { sourceImages, training };
  }

  /**
   * Resolve+validate source images for a relaunch, create the new training
   * record from the existing config, and bind the source images to it via a
   * single bounded bulk update.
   *
   * Extracted from `TrainingsOperationsController.relaunchTraining` (#2049
   * follow-up) to keep the controller under the runtime-complexity budget.
   */
  async relaunchTrainingWithSources(
    existingTraining: TrainingDocument,
    identity: TrainingOwnerMetadata,
  ): Promise<{
    sourceImages: TrainingSourceImage[];
    training: TrainingDocument;
  }> {
    const ownerIds = {
      brandId: resolveEntityId(identity.brandId) ?? null,
      organizationId: requireRelationId(
        identity.organizationId,
        'organizationId',
        'Training owner',
      ),
      userId: requireRelationId(identity.userId, 'userId', 'Training owner'),
    };
    const sourceIds = Array.isArray(existingTraining.sources)
      ? existingTraining.sources.flatMap((source) => {
          const sourceId = resolveEntityId(source);
          return sourceId ? [sourceId] : [];
        })
      : [];

    let sourceImages: TrainingSourceImage[] = [];
    if (sourceIds.length > 0) {
      const sourceResult = await this.ingredientsService.findAll(
        {
          where: {
            id: {
              in: sourceIds,
            },
            category: IngredientCategory.SOURCE,
            userId: ownerIds.userId,
          },
        },
        {
          pagination: false,
        },
        false,
      );

      sourceImages = ((sourceResult.docs as TrainingSourceImage[]) ?? []).map(
        (image) => ({
          id: image.id,
          metadata: image.metadata ?? {},
        }),
      );
    }

    if (sourceImages.length < 10) {
      throw new HttpException(
        {
          detail: 'Could not find all source images for relaunching training',
          title: 'Validation failed',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    // Training config (category/model/provider/seed/steps/trigger) lives in
    // the nested `config` JSON column on the Prisma model, not as top-level
    // fields. Read from there so the relaunch preserves the original setup.
    const existingConfig = (existingTraining.config ?? {}) as Record<
      string,
      unknown
    >;

    const newTraining = await this.create({
      brandId: existingTraining.brandId ?? ownerIds.brandId,
      config: {
        category: (existingConfig.category as string | undefined) || 'subject',
        model:
          (existingConfig.model as string | undefined) ||
          (await this.platformSettingsService.getFeatureSettings())
            .replicateTrainerModel,
        provider:
          (existingConfig.provider as string | undefined) || 'replicate',
        seed:
          typeof existingConfig.seed === 'number' ? existingConfig.seed : -1,
        status: IngredientStatus.PROCESSING,
        steps:
          typeof existingConfig.steps === 'number'
            ? existingConfig.steps
            : 1000,
        trigger: (existingConfig.trigger as string | undefined) || 'TOK',
      },
      description: existingTraining.description || '',
      label: existingTraining.label || 'Custom Model',
      organizationId: ownerIds.organizationId,
      sources: {
        connect: sourceImages.map((img) => ({ id: img.id })),
      },
      userId: ownerIds.userId,
    } as unknown as Parameters<TrainingsService['create']>[0]);

    if (!newTraining) {
      throw new HttpException(
        {
          detail: 'Failed to create new training',
          title: 'Failed to create new training',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    // Identical payload for every source image, so this collapses to a single
    // owner-scoped `updateMany` instead of N concurrent UPDATEs. `trainingId`
    // is the scalar FK — the legacy `training` relation alias is not remapped
    // by `normalizeData` and would reach Prisma unresolved.
    await this.ingredientsService.patchAll(
      {
        id: { in: sourceImages.map((img) => img.id) },
        userId: ownerIds.userId,
      },
      {
        category: IngredientCategory.SOURCE,
        trainingId: newTraining.id as string,
      },
    );

    return { sourceImages, training: newTraining };
  }

  /**
   * Create training zip file from source images
   */
  async createTrainingZip(
    trainingId: string,
    sourceImages: { id: string; metadata: { extension: string } }[],
    organizationId?: string,
  ): Promise<string> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(url, { imageCount: sourceImages.length, trainingId });

    const sourceKeys = await this.readTrainingSourceKeys(
      sourceImages,
      organizationId,
    );
    // Monitor memory before starting
    this.memoryMonitorService.checkMemory();

    const images: Buffer[] = [];
    const supportedFormats = ['jpg', 'jpeg', 'png', 'webp'];

    for (let i = 0; i < sourceImages.length; i++) {
      const img = sourceImages[i];
      const id = img.id;
      const extension = String(img.metadata?.extension || 'jpg').toLowerCase();

      if (!id) {
        continue;
      }

      try {
        if (!supportedFormats.includes(extension)) {
          this.logger.warn(
            `Skipping image ${i} with unsupported format: ${extension}`,
          );
          continue;
        }

        images.push(await this.readTrainingImage(id, sourceKeys.get(id)));

        // Monitor memory every 10 images
        if (images.length % 10 === 0) {
          this.memoryMonitorService.checkMemory();
        }
      } catch (error: unknown) {
        this.logger.error(`Failed to process training image ${i}`, error);
      }
    }

    // Ensure we have minimum required images
    if (images.length < 10) {
      throw new Error(
        `Failed to download minimum required images. Got ${images.length}, need at least 10`,
      );
    }

    return this.uploadTrainingArchive(
      trainingId,
      await zipTrainingImages(images),
    );
  }

  /**
   * The files service runs on its own disk, so no path crosses between the two:
   * the source is fetched here, and its pixels are prepared over there.
   */
  private async readTrainingImage(
    id: string,
    storageKey?: string,
  ): Promise<Buffer> {
    const url = storageKey
      ? await this.filesClientService.getPresignedDownloadUrlForObjectKey(
          storageKey,
          TRAINING_SOURCE_URL_TTL_SECONDS,
        )
      : `${this.configService.ingredientsEndpoint}/images/${id}`;
    const { data } = await downloadBounded(url, {
      createError: (reason, response) =>
        new Error(
          reason === 'too-large'
            ? 'Training source exceeds the size limit'
            : `Training source is unavailable (HTTP ${response?.status ?? 'unknown'})`,
        ),
      deadlineMs: TRAINING_SOURCE_TIMEOUT_MS,
      destination: publisherMediaDestination(
        url,
        this.configService.cdnUrl,
        true,
      ),
      maxBytes: TRAINING_SOURCE_MAX_BYTES,
      timeoutError: new Error('Training source download timed out'),
    });
    const { outputs } = await this.filesClientService.processImage(data, {
      outputs: [
        {
          encode: { format: 'jpeg', quality: 80 },
          steps: [
            { op: 'rotate' },
            { op: 'resize', width: 1080, withoutEnlargement: true },
          ],
        },
      ],
    });
    const prepared = outputs[0]?.data;
    if (!prepared?.length) {
      throw new Error('Training source could not be prepared');
    }
    return prepared;
  }

  private async readTrainingSourceKeys(
    sourceImages: TrainingSourceImage[],
    organizationId?: string,
  ): Promise<Map<string, string>> {
    const sourceKeys = new Map<string, string>();
    if (!this.configService.isAuthorizedMediaDeliveryEnabled) return sourceKeys;
    if (!organizationId || !this.authorizedMediaUrls)
      throw new Error('An authorized training organization is required');
    const sources = await this.authorizedMediaUrls.readSources(
      organizationId,
      sourceImages.map((source) => source.id),
    );
    if (
      sources.length !==
        new Set(sourceImages.map((source) => source.id)).size ||
      sources.some((source) => source.category !== IngredientCategory.IMAGE)
    )
      throw new Error('Training sources are unavailable');
    for (const source of sources)
      sourceKeys.set(source.id, requireStoredMediaKey(source));
    return sourceKeys;
  }

  private async uploadTrainingArchive(
    trainingId: string,
    archive: Buffer,
  ): Promise<string> {
    // Upload zip to S3 under trainings/<trainingId>.
    const s3Key = this.configService.isAuthorizedMediaDeliveryEnabled
      ? `${trainingId}/${randomUUID()}.zip`
      : `${trainingId}/${trainingId}.zip`;
    const uploaded = await this.filesClientService.uploadToS3(
      s3Key,
      'trainings',
      {
        contentType: 'application/zip',
        data: archive,
        type: FileInputType.BUFFER,
      },
    );

    if (this.configService.isAuthorizedMediaDeliveryEnabled) {
      const storageKey = uploaded.s3Key;
      if (typeof storageKey !== 'string' || storageKey.length === 0)
        throw new Error('Training archive has no canonical stored key');
      return this.filesClientService.getPresignedDownloadUrlForObjectKey(
        storageKey,
      );
    }
    return `${this.configService.ingredientsEndpoint}/trainings/${s3Key}`;
  }

  /**
   * Launch training on Replicate
   */
  async launchTraining(
    training: unknown,
    uploadedUrl: string,
  ): Promise<string> {
    const launchConfig = this.normalizeLaunchTraining(training);

    // Derive destination from training id to avoid persisting user-provided values
    const destination: `${string}/${string}` = `${this.configService.get('REPLICATE_OWNER')}/${launchConfig.id}`;

    const externalId = await this.replicateService.runTraining(
      destination,
      {
        input_images: uploadedUrl,
        lora_type: launchConfig.type,
        seed: launchConfig.seed,
        training_steps: launchConfig.steps,
        trigger_word: launchConfig.trigger,
      },

      (await this.platformSettingsService.getFeatureSettings())
        .replicateTrainerModel,
    );

    // Update training with external training ID
    await this.patch(launchConfig.id, {
      externalId,
    });

    // Emit websocket event for training processing
    await this.websocketService.publishTrainingStatus(
      launchConfig.id,
      IngredientStatus.PROCESSING,
      launchConfig.user,
      { externalId, training },
    );

    return externalId;
  }

  private normalizeLaunchTraining(training: unknown): {
    id: string;
    seed?: number;
    steps: number;
    trigger: string;
    type?: string;
    user: string;
  } {
    const trainingRecord = this.readObjectRecord(training);
    if (!trainingRecord) {
      throw new Error('Training payload is invalid');
    }

    const trainingId = this.readString(trainingRecord.id);
    if (!trainingId) {
      throw new Error('Training id is missing');
    }

    return {
      id: trainingId,
      seed: this.readNumber(this.readTrainingField(trainingRecord, 'seed')),
      steps:
        this.readNumber(this.readTrainingField(trainingRecord, 'steps')) ??
        1000,
      trigger:
        this.readString(this.readTrainingField(trainingRecord, 'trigger')) ??
        'TOK',
      type: this.readString(this.readTrainingField(trainingRecord, 'type')),
      user: this.readString(trainingRecord.userId) ?? 'unknown',
    };
  }

  private readTrainingField(
    training: Record<string, unknown>,
    field: string,
  ): unknown {
    if (field in training) {
      return training[field];
    }

    return this.readObjectRecord(training.config)?.[field];
  }

  private readNumber(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }

    return undefined;
  }

  private readObjectRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : null;
  }

  private readString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
      ? value
      : undefined;
  }

  /**
   * Count an organization's trainings. Encapsulates the raw Prisma aggregation
   * so fleet callers don't reach into `.prisma.*`.
   */
  async countTrainingsByOrganization(organizationId: string): Promise<number> {
    return this.prisma.training.count({
      where: scopedWhere(organizationId, {}),
    });
  }

  /**
   * Group an organization's trainings by stage.
   */
  async groupTrainingsByStage(
    organizationId: string,
  ): Promise<Array<{ stage: string | null; count: number }>> {
    const groups = await this.prisma.training.groupBy({
      _count: { id: true },
      by: ['stage'],
      where: scopedWhere(organizationId, {}),
    });

    return groups.map((group) => ({
      count: group._count.id,
      stage: group.stage,
    }));
  }
}
