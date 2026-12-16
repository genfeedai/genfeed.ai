import { createHash } from 'node:crypto';
import { BrandCoverStyleService } from '@api/collections/brands/services/brand-cover-style.service';
import { ImagesService } from '@api/collections/images/services/images.service';
import {
  readGenerationHarness,
  updateGenerationHarness,
} from '@api/collections/ingredients/utils/generation-harness-update.util';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type {
  StillBrandLayerPlan,
  StillBrandLayerSource,
} from '@api/services/still-brand-layer/still-brand-layer.types';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  FileInputType,
  IngredientCategory,
  IngredientOrigin,
  IngredientRelationKind,
  IngredientStatus,
  MetadataExtension,
  TransformationCategory,
} from '@genfeedai/contracts';
import type {
  GenerationBrandLayerReceipt,
  GenerationBrandLayerRequest,
  GenerationHarnessReceipt,
  IWatermarkLayer,
  WatermarkPosition,
} from '@genfeedai/contracts/interfaces';
import {
  createStorageProvider,
  STORAGE_READ_MAX_BYTES,
} from '@genfeedai/storage';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const STORAGE_READ_TIMEOUT_MS = 15_000;

/** The headline sits along the bottom edge, so a logo there moves to the top. */
const POSITION_ABOVE_HEADLINE: Record<WatermarkPosition, WatermarkPosition> = {
  'bottom-left': 'top-left',
  'bottom-right': 'top-right',
  'top-left': 'top-left',
  'top-right': 'top-right',
};

/**
 * Lays the brand's own logo file and the exact headline over a finished still
 * (#11033), on a copy. The generated picture stays as the model made it, and a
 * layer that cannot be made is written on its receipt, never on its status or
 * its price.
 */
@Traced()
@Injectable()
export class StillBrandLayerService {
  private readonly context = { service: StillBrandLayerService.name };
  private readonly storage = createStorageProvider();

  constructor(
    private readonly prisma: PrismaService,
    private readonly coverStyles: BrandCoverStyleService,
    private readonly files: FilesClientService,
    private readonly images: ImagesService,
    private readonly metadata: MetadataService,
    private readonly shared: SharedService,
    private readonly logger: LoggerService,
  ) {}

  /** Makes the layered copy once; a still that asked for none is left alone. */
  async apply(organizationId: string, ingredientId: string): Promise<void> {
    const row = await this.prisma.ingredient.findFirst({
      where: scopedWhere(organizationId, {
        category: IngredientCategory.IMAGE,
        id: ingredientId,
      }),
    });
    if (readGenerationHarness(row?.generationHarness)?.brandLayer === undefined)
      return;
    if (!row) return;

    // One process wins the step from `pending`; a repeated event finds it taken.
    const harness = await updateGenerationHarness(
      this.prisma,
      organizationId,
      ingredientId,
      (current) =>
        current.brandLayer?.status === 'pending'
          ? {
              ...current,
              brandLayer: { ...current.brandLayer, status: 'applying' },
            }
          : null,
    );
    if (!harness?.brandLayer) return;

    const outcome = await this.render(
      {
        brandId: row.brandId,
        harness,
        id: ingredientId,
        organizationId,
        s3Key: row.s3Key,
        userId: row.userId,
      },
      harness.brandLayer,
    );
    await updateGenerationHarness(
      this.prisma,
      organizationId,
      ingredientId,
      (current) =>
        current.brandLayer
          ? { ...current, brandLayer: { ...current.brandLayer, ...outcome } }
          : null,
    );
  }

  private async render(
    source: StillBrandLayerSource,
    request: GenerationBrandLayerRequest,
  ): Promise<
    Pick<GenerationBrandLayerReceipt, 'ingredientId' | 'reason' | 'status'>
  > {
    try {
      const plan = await this.plan(source, request);
      const reason =
        request.logo && plan.layers.length === 0
          ? ({ reason: 'no_brand_logo' } as const)
          : {};
      if (plan.layers.length === 0 && !plan.title)
        return { ...reason, status: 'failed' };
      return {
        ...reason,
        ingredientId: await this.saveCopy(source, plan),
        status: 'applied',
      };
    } catch (error: unknown) {
      this.logger.error('The brand layer could not be laid over a still', {
        ...this.context,
        error,
        ingredientId: source.id,
        organizationId: source.organizationId,
      });
      return { reason: 'render_failed', status: 'failed' };
    }
  }

  private async plan(
    { brandId, organizationId }: StillBrandLayerSource,
    { headline, logo }: GenerationBrandLayerRequest,
  ): Promise<StillBrandLayerPlan> {
    const [style, lightStyle] = await Promise.all([
      this.coverStyles.resolveCoverStyle(brandId, organizationId),
      this.coverStyles.resolveCoverStyle(brandId, organizationId, 'light'),
    ]);
    const mark = logo
      ? this.logoLayer(
          style?.signature,
          lightStyle?.signature?.logoStorageKey,
          Boolean(headline),
        )
      : undefined;
    return {
      layers: mark ? [mark] : [],
      ...(headline
        ? {
            title: {
              style: { ...style?.title, placement: 'bottom' },
              text: headline,
            },
          }
        : {}),
    };
  }

  /** The kit's logo file where the kit puts it. A text mark is not a logo. */
  private logoLayer(
    signature: IWatermarkLayer | undefined,
    lightLogoStorageKey: string | undefined,
    hasHeadline: boolean,
  ): IWatermarkLayer | undefined {
    const logoStorageKey = signature?.logoStorageKey ?? lightLogoStorageKey;
    if (!signature || !logoStorageKey) return undefined;
    const { text: _text, ...placement } = signature;
    return {
      ...placement,
      ...(lightLogoStorageKey && lightLogoStorageKey !== logoStorageKey
        ? { lightLogoStorageKey }
        : {}),
      logoStorageKey,
      position: hasHeadline
        ? POSITION_ABOVE_HEADLINE[placement.position]
        : placement.position,
    };
  }

  /** Renders the layer and files the result beside the clean picture. */
  private async saveCopy(
    source: StillBrandLayerSource,
    plan: StillBrandLayerPlan,
  ): Promise<string> {
    if (!source.s3Key || !source.brandId || !source.userId)
      throw new Error('still_brand_layer_source_incomplete');
    const rendered = await this.files.watermarkExport({
      category: 'images',
      storageKey: source.s3Key,
      ...plan,
    });
    const { bytes } = await this.storage.readVersionedBytes(
      rendered.storageKey,
      {
        maxBytes: STORAGE_READ_MAX_BYTES,
        timeoutMs: STORAGE_READ_TIMEOUT_MS,
      },
    );
    const { ingredientData, metadataData } =
      await this.shared.createMediaDocumentsInternal({
        brandId: source.brandId,
        category: IngredientCategory.IMAGE,
        extension: MetadataExtension.PNG,
        generationHarness: this.copyHarness(source, plan),
        organizationId: source.organizationId,
        origin: IngredientOrigin.GENERATED,
        parentId: source.id,
        relationKind: IngredientRelationKind.DERIVATIVE,
        status: IngredientStatus.PROCESSING,
        userId: source.userId,
      });
    try {
      const upload = await this.files.uploadToS3(ingredientData.id, 'images', {
        contentType: 'image/png',
        data: Buffer.from(bytes),
        type: FileInputType.BUFFER,
      });
      if (typeof upload.s3Key !== 'string')
        throw new Error('still_brand_layer_upload_unaddressed');
      await this.metadata.patch(
        metadataData.id,
        new MetadataEntity({
          height: upload.height,
          size: upload.size ?? bytes.byteLength,
          width: upload.width,
        }),
      );
      await this.images.patch(ingredientData.id, {
        s3Key: upload.s3Key,
        ...(typeof upload.thumbnailKey === 'string'
          ? { thumbnailKey: upload.thumbnailKey }
          : {}),
        status: IngredientStatus.GENERATED,
        transformations: [TransformationCategory.EDITED],
      });
      return ingredientData.id;
    } catch (error: unknown) {
      await this.images.patch(ingredientData.id, {
        status: IngredientStatus.FAILED,
      });
      throw error;
    }
  }

  /**
   * The copy keeps how the picture was made and names the picture it came
   * from. The measured colours describe the clean pixels, so they stay there.
   * Only a full receipt ever asks for a layer, so the stored JSON is one.
   */
  private copyHarness(
    { harness, id }: StillBrandLayerSource,
    plan: StillBrandLayerPlan,
  ): GenerationHarnessReceipt {
    const { brandPalette: _brandPalette, ...rest } = harness;
    return {
      ...rest,
      brandLayer: {
        ...(plan.title ? { headline: plan.title.text } : {}),
        layerHash: `sha256:${createHash('sha256')
          .update(JSON.stringify(plan))
          .digest('hex')}`,
        ...(plan.layers.length > 0 ? { logo: true } : {}),
        sourceIngredientId: id,
        status: 'applied',
        version: 1,
      },
    } as GenerationHarnessReceipt;
  }
}
