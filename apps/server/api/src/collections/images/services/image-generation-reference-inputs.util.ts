import type { BrandsService } from '@api/collections/brands/services/brands.service';
import { resolveBrandDefaultReferences } from '@api/collections/brands/utils/brand-default-references.util';
import type { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import type { ImageReferenceInputs } from '@api/collections/images/services/image-generation.types';
import type { ImageGenerationAdmissionService } from '@api/collections/images/services/image-generation-admission.service';
import {
  bindKleinGrants,
  KleinPictureError,
} from '@api/helpers/utils/credits/klein-reference.util';
import { isFlux3ImageModel, MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';

/**
 * The reference images a request dispatches with. A request that attached
 * nothing gets the brand's own references (style, then product), unless it is
 * an edit, branding is off, the prompt runs raw or the caller removed the
 * defaults it was shown (`skipBrandReferences`). The receipt records the
 * attached asset ids, or why a model that accepts none got none.
 */
export const resolveImageReferenceInputs = traced(
  'resolveImageReferenceInputs',
  async (params: {
    admissionService: ImageGenerationAdmissionService;
    brandId: string;
    brandsService: BrandsService;
    createImageDto: CreateImageDto;
    editingSourceUrls?: string[];
    generationHarness: GenerationHarnessReceipt;
    grantedAvatarOwners: ReadonlyMap<string, string>;
    isEditing: boolean;
    model: string;
    organizationId: string;
    referenceIds: string[];
  }): Promise<ImageReferenceInputs> => {
    const { createImageDto, generationHarness, organizationId } = params;
    const defaults =
      params.isEditing ||
      generationHarness.brandMode === 'raw' ||
      createImageDto.brandingMode === 'off' ||
      createImageDto.skipBrandReferences === true ||
      params.referenceIds.length > 0
        ? undefined
        : resolveBrandDefaultReferences({
            brandKit: await params.brandsService.resolveBrandKitAssets(
              params.brandId,
              organizationId,
            ),
            brandingMode: createImageDto.brandingMode,
            explicitReferenceIds: params.referenceIds,
            modelKey: params.model,
          });
    const attachedAssetIds = defaults?.attachedAssetIds ?? [];
    const referenceIds = [...params.referenceIds, ...attachedAssetIds];

    const referenceImageUrls =
      params.editingSourceUrls ??
      (isFlux3ImageModel(params.model)
        ? await params.admissionService.resolveFlux3References(
            organizationId,
            params.brandId,
            referenceIds,
          )
        : params.model ===
            MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B
          ? // The general resolver omits missing records. A priced reference must
            // keep its position or fail before a cheaper request can be admitted.
            await Promise.all(
              referenceIds.map(async (id, index) => {
                const [url] =
                  await params.admissionService.resolveReferenceImageUrls(
                    organizationId,
                    [id],
                    params.grantedAvatarOwners,
                  );
                if (!url) throw new KleinPictureError(index + 1);
                return url;
              }),
            )
          : await params.admissionService.resolveReferenceImageUrls(
              organizationId,
              referenceIds,
              params.grantedAvatarOwners,
            ));

    const isRecorded =
      attachedAssetIds.length > 0 || defaults?.skippedReason !== undefined;
    return {
      brandReferences: defaults?.references.length
        ? defaults.references
        : undefined,
      generationHarness: isRecorded
        ? {
            ...generationHarness,
            brandReferences: {
              attachedAssetIds: [...attachedAssetIds],
              ...(defaults?.skippedReason
                ? { skippedReason: defaults.skippedReason }
                : {}),
            },
          }
        : generationHarness,
      ...(params.model ===
        MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B &&
      params.grantedAvatarOwners.size
        ? {
            kleinGrants: bindKleinGrants(
              params.brandId,
              referenceIds,
              referenceImageUrls,
              params.grantedAvatarOwners,
            ),
          }
        : {}),
      referenceIds,
      referenceImageUrls,
    };
  },
);
